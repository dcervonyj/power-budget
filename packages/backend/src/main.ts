import 'reflect-metadata';
import { initSentry } from './infrastructure/sentry/initSentry.js';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { SentryExceptionFilter } from './infrastructure/sentry/SentryExceptionFilter.js';
import { configureHttpSecurity } from './bootstrap/http-security.js';
import { loadAppConfig } from './config/load-app-config.js';
import {
  announceEmbeddedWorker,
  embeddedWorkerDeps,
  startEmbeddedWorker,
} from './bootstrap/embedded-worker.js';
import { createHttpAdapter } from './bootstrap/http-logging.js';
import { createRootLogger, PinoNestLogger } from './infrastructure/observability/app-logger.js';

async function bootstrap() {
  // Fails fast, listing every missing/invalid variable (weak JWT_SECRET, wildcard CORS, ...).
  const config = loadAppConfig('api');
  initSentry(config);

  // One JSON line per event; Fastify and Nest share the logger, request ids included (OPS-001).
  const rootLogger = createRootLogger({ level: config.logLevel, role: 'api' });
  const logger = new PinoNestLogger(rootLogger);
  const adapter = createHttpAdapter(config, rootLogger);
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

  // Response compression is deliberately NOT registered here (CLN-056 / PERF-16). Checked
  // 28 Oct 2026: `curl -sD- -o/dev/null -H 'Accept-Encoding: gzip, br'
  // https://power-budget-api-eu.onrender.com/health` returns `content-encoding: br` with
  // `server: cloudflare`; Render's edge already compresses application/json (a 400 from
  // POST /auth/login too). See docs/mvp/adr/ADR-003-render-starter-always-on.md.

  // Readiness reads `starting` from the first request on, not the `disabled` default.
  const workerDeps = embeddedWorkerDeps(logger);
  announceEmbeddedWorker(config, workerDeps);

  const port = config.port;
  await app.listen(port, '0.0.0.0');
  logger.log({ event: 'api_listening', port }, 'Bootstrap');

  // Free-tier topology (ADR-002): a single container runs API + worker.
  // Standalone worker deployments use dist/src/worker.main.js instead.
  await startEmbeddedWorker(config, workerDeps);
}

bootstrap().catch((err: unknown) => {
  console.error('API bootstrap failed', err);
  process.exit(1);
});
