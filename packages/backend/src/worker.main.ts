import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module';
import { loadAppConfig } from './config/load-app-config.js';
import { createRootLogger, PinoNestLogger } from './infrastructure/observability/app-logger.js';

async function bootstrap(): Promise<void> {
  const config = loadAppConfig('worker');
  const logger = new PinoNestLogger(createRootLogger({ level: config.logLevel, role: 'worker' }));
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger });
  app.enableShutdownHooks();
  logger.log(
    'Worker started — consuming queues: bank-sync, notification-dispatch, period-close, ecb-fx',
    'Bootstrap',
  );
}

bootstrap().catch((err) => {
  // The logger may not exist yet (invalid configuration): plain stderr, then exit.
  console.error('Worker bootstrap failed', err);
  process.exit(1);
});
