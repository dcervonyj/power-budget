import type { INestApplicationContext, LoggerService, LogLevel, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AppConfig } from '../config/AppConfig.js';
import type { LogEvent } from '../domain/observability/log-events.js';
import { QueueModule } from '../infrastructure/queue/queue.module.js';
import type { EmbeddedWorkerStatus } from '../health/EmbeddedWorkerStatus.js';
import {
  BootingContextModules,
  disposeFailedContext,
  type FailedContextDisposal,
  withCapturedModules,
} from './failed-context-disposal.js';

export interface EmbeddedWorkerDeps {
  /** Loads and boots the worker context; only called when START_WORKER=true. */
  readonly boot: () => Promise<INestApplicationContext>;
  /**
   * Resolves when nothing of the previous failed attempt is still being built: a retry never
   * starts before that, or two sets of workers and connections would overlap.
   */
  readonly whenQuiet?: () => Promise<void>;
  /** Whether every queue worker of the booted context is still running (readiness). */
  readonly workersRunning: (worker: INestApplicationContext) => boolean;
  /** Allow-listed log events only (OPS-001): no sentence built from data. */
  readonly log: (entry: LogEvent) => void;
  /**
   * The message is a code-built sentence and `error` may carry data: a sink must never write
   * either as text (production logs the error class only).
   */
  readonly logError: (message: string, error: unknown) => void;
  /** Runs `run` once after `delayMs` (setTimeout in production). */
  readonly schedule: (run: () => void, delayMs: number) => void;
}

/** Wait before start attempt 2, 3, ...; the last delay repeats for as long as the start fails. */
export const WORKER_START_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000];

export function workerStartRetryDelayMs(failedAttempts: number): number {
  const index = Math.min(Math.max(failedAttempts, 1), WORKER_START_RETRY_DELAYS_MS.length) - 1;
  const delay = WORKER_START_RETRY_DELAYS_MS[index];
  if (delay === undefined) {
    throw new Error(`No worker start retry delay for ${failedAttempts} failed attempts`);
  }

  return delay;
}

/**
 * `abortOnError: false` is what keeps the API alive: with Nest's default a failed context
 * init calls process.exit(1) inside NestFactory, before the caller sees any error.
 * A start that fails half-way is disposed before the error is rethrown: the queue workers,
 * crons and connections it already opened are shut down, so retries do not pile them up.
 */
export function createWorkerBoot(
  loadModule: () => Promise<Type<unknown>>,
  logError: EmbeddedWorkerDeps['logError'],
  logger: LoggerService | LogLevel[] = ['log', 'warn', 'error'],
): Pick<EmbeddedWorkerDeps, 'boot' | 'whenQuiet'> {
  const last: { disposal: FailedContextDisposal | null } = { disposal: null };
  const boot = async (): Promise<INestApplicationContext> => {
    const booting = new BootingContextModules();
    try {
      return await NestFactory.createApplicationContext(
        withCapturedModules(await loadModule(), booting),
        { logger, abortOnError: false },
      );
    } catch (error) {
      last.disposal = await disposeFailedContext(booting, logError);
      throw error;
    }
  };

  async function whenQuiet(): Promise<void> {
    await last.disposal?.quiet();
  }

  return { boot, whenQuiet };
}

async function loadWorkerModule(): Promise<Type<unknown>> {
  // Lazy import: with START_WORKER=false the worker module graph (processors, crons,
  // mjml, a second Redis/Postgres connection set) is never loaded (CLN-056 / PERF-05).
  const { WorkerModule } = await import('../worker/worker.module.js');

  return WorkerModule;
}

function scheduleUnref(run: () => void, delayMs: number): void {
  // unref: a pending retry must not hold a process that is shutting down.
  setTimeout(run, delayMs).unref();
}

/** The error class is the only part of an error that reaches a log line. */
function errorClass(error: unknown): string {
  return error instanceof Error ? error.constructor.name : typeof error;
}

/** Production wiring; `logger` is the process logger, so worker lines are JSON too. */
export function embeddedWorkerDeps(logger: LoggerService): EmbeddedWorkerDeps {
  const logError: EmbeddedWorkerDeps['logError'] = (_message, error) => {
    logger.error(
      { event: 'embedded_worker_error', error_class: errorClass(error) },
      'EmbeddedWorker',
    );
  };

  return {
    ...createWorkerBoot(loadWorkerModule, logError, logger),
    workersRunning: (worker) => worker.get(QueueModule).workersRunning(),
    log: (entry) => logger.log(entry, 'EmbeddedWorker'),
    logError,
    schedule: scheduleUnref,
  };
}

async function takeIntoUse(
  worker: INestApplicationContext,
  deps: EmbeddedWorkerDeps,
): Promise<void> {
  try {
    worker.enableShutdownHooks();
  } catch (error) {
    await worker
      .close()
      .catch((closeError: unknown) =>
        deps.logError('Closing the embedded worker after a failed start failed', closeError),
      );
    throw error;
  }
}

/**
 * One start attempt. A failure is logged and reported as not ready, and the next attempt
 * is scheduled with backoff. Never rejects: the API that is already listening keeps serving.
 * `boot` disposes a context that failed half-way; a context that booted but could not be
 * taken into use is closed here, so no attempt leaves workers or connections behind.
 */
async function attemptStart(
  status: EmbeddedWorkerStatus,
  deps: EmbeddedWorkerDeps,
  attempt: number,
): Promise<boolean> {
  try {
    const worker = await deps.boot();
    await takeIntoUse(worker, deps);
    status.set('running', () => deps.workersRunning(worker));
  } catch (error) {
    const delayMs = workerStartRetryDelayMs(attempt);
    status.set('failed');
    deps.logError(
      `Embedded worker failed to start (attempt ${attempt}); the API keeps serving, next attempt in ${delayMs} ms`,
      error,
    );
    deps.schedule(() => void retryWhenQuiet(status, deps, attempt + 1), delayMs);

    return false;
  }
  deps.log({ event: 'embedded_worker_started' });

  return true;
}

/** The backoff has passed; the retry also waits for every provider of the failed attempt to settle. */
async function retryWhenQuiet(
  status: EmbeddedWorkerStatus,
  deps: EmbeddedWorkerDeps,
  attempt: number,
): Promise<void> {
  await deps.whenQuiet?.();
  await attemptStart(status, deps, attempt);
}

/**
 * Free-tier topology (ADR-002): a single container runs API + worker. Standalone worker
 * deployments use dist/src/worker.main.js instead. Resolves whether the worker is running
 * after the first attempt; later attempts run in the background and update `status`.
 */
export async function startEmbeddedWorker(
  config: Pick<AppConfig, 'startWorker'>,
  status: EmbeddedWorkerStatus,
  deps: EmbeddedWorkerDeps,
): Promise<boolean> {
  if (!config.startWorker) {
    status.set('disabled');

    return false;
  }
  status.set('starting');

  return attemptStart(status, deps, 1);
}
