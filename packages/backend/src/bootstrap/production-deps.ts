import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from '../app.module.js';
import { loadAppConfig } from '../config/load-app-config.js';
import type { AppConfig } from '../config/AppConfig.js';
import { initSentry } from '../infrastructure/sentry/initSentry.js';
import { SentryExceptionFilter } from '../infrastructure/sentry/SentryExceptionFilter.js';
import { createRootLogger, PinoNestLogger } from '../infrastructure/observability/app-logger.js';
import type { ApiBootstrapDeps } from './api-bootstrap.js';
import { EmbeddedWorkerStatus } from '../health/EmbeddedWorkerStatus.js';
import { embeddedWorkerDeps } from './embedded-worker.js';
import { createHttpAdapter } from './http-logging.js';
import { configureHttpSecurity } from './http-security.js';

/** Production wiring of the API boot sequence; the order is in `bootstrapApi`. */
export function productionApiDeps(): ApiBootstrapDeps<AppConfig, PinoNestLogger> {
  return {
    loadConfig: () => loadAppConfig('api'),
    initObservability: (config) => {
      initSentry(config);

      return new PinoNestLogger(createRootLogger({ level: config.logLevel, role: 'api' }));
    },
    createApp: async (config, logger) => {
      const adapter = createHttpAdapter(config, logger.root);
      const nestApp: INestApplication = await NestFactory.create(AppModule, adapter, {
        logger,
        // Webhook signature checks (Resend/Svix) need the exact request bytes.
        rawBody: true,
      });
      const app = nestApp as unknown as NestFastifyApplication;

      // Swagger only with SWAGGER_ENABLED=true; CORS only from CORS_ORIGINS.
      await configureHttpSecurity(nestApp, {
        CORS_ORIGINS: config.corsOrigins,
        SWAGGER_ENABLED: String(config.swaggerEnabled),
      });
      app.useGlobalFilters(new SentryExceptionFilter());
      // SIGTERM (Render deploy) closes queues and the shared queue Redis connection (CLN-056).
      nestApp.enableShutdownHooks();

      // Response compression is deliberately NOT registered here (CLN-056 / PERF-16): Render's
      // edge already compresses application/json. See docs/mvp/adr/ADR-003-render-starter-always-on.md.
      return {
        listen: (port, host) => app.listen(port, host),
        workerStatus: nestApp.get(EmbeddedWorkerStatus),
      };
    },
    workerDeps: embeddedWorkerDeps,
  };
}
