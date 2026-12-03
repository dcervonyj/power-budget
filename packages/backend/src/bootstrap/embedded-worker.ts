import type { INestApplicationContext, LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AppConfig } from '../config/AppConfig.js';
import { QueueModule } from '../infrastructure/queue/queue.module.js';
import {
  setEmbeddedWorkerState,
  type EmbeddedWorkerState,
} from '../infrastructure/observability/worker-status.js';

export interface EmbeddedWorkerDeps {
  /** Loads and boots the worker context; only called when START_WORKER=true. */
  readonly boot: () => Promise<INestApplicationContext>;
  readonly log: (message: string) => void;
  /** Whether every queue worker of the booted context is still running (readiness). */
  readonly workersRunning: (worker: INestApplicationContext) => boolean;
  readonly report: (state: EmbeddedWorkerState) => void;
}

/** Production wiring; `logger` is the process logger, so worker lines are JSON too. */
export function embeddedWorkerDeps(logger: LoggerService): EmbeddedWorkerDeps {
  return {
    boot: async () => {
      // Lazy import: with START_WORKER=false the worker module graph (processors, crons,
      // mjml, a second Redis/Postgres connection set) is never loaded (CLN-056 / PERF-05).
      const { WorkerModule } = await import('../worker/worker.module.js');

      return NestFactory.createApplicationContext(WorkerModule, { logger });
    },
    log: (message) => logger.log(message, 'EmbeddedWorker'),
    workersRunning: (worker) => {
      return worker.get(QueueModule).workersRunning();
    },
    report: setEmbeddedWorkerState,
  };
}

/**
 * Free-tier topology (ADR-002): a single container runs API + worker. Standalone worker
 * deployments use dist/src/worker.main.js instead. Returns whether a worker was started.
 * Each step is reported to the readiness check: `starting` while the context boots,
 * `running` (with a probe of the queue workers) once it is up, `failed` when the boot threw.
 */
export async function startEmbeddedWorker(
  config: Pick<AppConfig, 'startWorker'>,
  deps: EmbeddedWorkerDeps,
): Promise<boolean> {
  if (!config.startWorker) {
    deps.report({ status: 'disabled' });

    return false;
  }
  deps.report({ status: 'starting' });
  try {
    const worker = await deps.boot();
    worker.enableShutdownHooks();
    deps.report({ status: 'running', probe: () => deps.workersRunning(worker) });
  } catch (err) {
    deps.report({ status: 'failed' });
    throw err;
  }
  deps.log('Embedded worker started (single-process free-tier topology)');

  return true;
}

/**
 * The API start sequence: readiness reads `starting` (START_WORKER=true) or `disabled` BEFORE
 * the port accepts a request, so a probe in the boot gap never gets a 200 from a process whose
 * worker is not up; then the embedded worker boots. `listen` opens the port.
 */
export async function listenThenStartWorker(
  config: Pick<AppConfig, 'startWorker'>,
  deps: EmbeddedWorkerDeps,
  listen: () => Promise<void>,
): Promise<boolean> {
  deps.report(config.startWorker ? { status: 'starting' } : { status: 'disabled' });
  await listen();

  return startEmbeddedWorker(config, deps);
}

/** The part of the Nest app the start sequence needs: the only way main.ts opens the port. */
export interface ListeningApp {
  listen(port: number, host: string): Promise<unknown>;
}

/**
 * The one place the API opens its port (main.ts has no other `listen`), so readiness reads
 * `starting`/`disabled` before the first request can arrive, whatever main.ts does.
 */
export async function startApiServer(
  app: ListeningApp,
  port: number,
  config: Pick<AppConfig, 'startWorker'>,
  deps: EmbeddedWorkerDeps,
  logger: LoggerService,
): Promise<boolean> {
  return listenThenStartWorker(config, deps, async () => {
    await app.listen(port, '0.0.0.0');
    logger.log({ event: 'api_listening', port }, 'Bootstrap');
  });
}
