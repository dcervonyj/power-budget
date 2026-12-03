import type { LogEvent } from '../domain/observability/log-events.js';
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
  readonly log: (entry: LogEvent) => void;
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
    log: (entry) => logger.log(entry, 'EmbeddedWorker'),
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
  deps.log({ event: 'embedded_worker_started' });

  return true;
}
