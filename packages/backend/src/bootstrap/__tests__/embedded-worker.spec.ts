import { describe, it, expect, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { INestApplicationContext } from '@nestjs/common';
import type { LogEvent } from '../../domain/observability/log-events.js';
import { EmbeddedWorkerStatus } from '../../health/EmbeddedWorkerStatus.js';
import {
  startEmbeddedWorker,
  workerStartRetryDelayMs,
  WORKER_START_RETRY_DELAYS_MS,
  type EmbeddedWorkerDeps,
} from '../embedded-worker.js';

interface Scheduled {
  readonly run: () => void;
  readonly delayMs: number;
}

function depsWith(boot: EmbeddedWorkerDeps['boot']): {
  deps: EmbeddedWorkerDeps;
  log: ReturnType<typeof vi.fn<(entry: LogEvent) => void>>;
  logError: ReturnType<typeof vi.fn<(message: string, error: unknown) => void>>;
  scheduled: Scheduled[];
} {
  const scheduled: Scheduled[] = [];
  const log = vi.fn<(entry: LogEvent) => void>();
  const logError = vi.fn<(message: string, error: unknown) => void>();

  return {
    deps: {
      boot,
      workersRunning: () => true,
      log,
      logError,
      schedule: (run, delayMs) => void scheduled.push({ run, delayMs }),
    },
    log,
    logError,
    scheduled,
  };
}

/** Runs the pending retry and waits for its attempt to settle. */
async function runRetry(scheduled: Scheduled[]): Promise<void> {
  const next = scheduled.shift();
  if (next === undefined) {
    throw new Error('No retry is scheduled');
  }
  next.run();
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('startEmbeddedWorker', () => {
  it('does not load or boot the worker when START_WORKER=false, and stays ready', async () => {
    const boot = vi.fn<EmbeddedWorkerDeps['boot']>();
    const status = new EmbeddedWorkerStatus();
    const { deps, log, scheduled } = depsWith(boot);

    const started = await startEmbeddedWorker({ startWorker: false }, status, deps);

    expect(started).toBe(false);
    expect(boot).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(scheduled).toEqual([]);
    expect(status.state).toBe('disabled');
    expect(status.ready).toBe(true);
  });

  it('boots the worker once and enables shutdown hooks when START_WORKER=true', async () => {
    const context = createMock<INestApplicationContext>();
    const boot = vi.fn<EmbeddedWorkerDeps['boot']>().mockResolvedValue(context);
    const status = new EmbeddedWorkerStatus();
    const { deps, log, logError, scheduled } = depsWith(boot);

    const started = await startEmbeddedWorker({ startWorker: true }, status, deps);

    expect(started).toBe(true);
    expect(boot).toHaveBeenCalledTimes(1);
    expect(context.enableShutdownHooks).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({ event: 'embedded_worker_started' });
    expect(logError).not.toHaveBeenCalled();
    expect(scheduled).toEqual([]);
    expect(status.state).toBe('running');
    expect(status.ready).toBe(true);
  });

  it('reports the queue workers of the running context to the readiness check', async () => {
    const context = createMock<INestApplicationContext>();
    const status = new EmbeddedWorkerStatus();
    const { deps } = depsWith(async () => context);
    const workersRunning = vi.spyOn(deps, 'workersRunning').mockReturnValue(true);

    await startEmbeddedWorker({ startWorker: true }, status, deps);

    expect(status.workersRunning).toBe(true);
    expect(workersRunning).toHaveBeenCalledWith(context);
    workersRunning.mockReturnValue(false);
    expect(status.workersRunning).toBe(false);
  });

  it('closes a booted worker that cannot be taken into use, then retries (review F1)', async () => {
    const failure = new Error('shutdown hooks could not be enabled');
    const close = vi.fn<INestApplicationContext['close']>().mockResolvedValue(undefined);
    const broken = createMock<INestApplicationContext>({
      enableShutdownHooks: () => {
        throw failure;
      },
      close,
    });
    const healthy = createMock<INestApplicationContext>();
    const boot = vi
      .fn<EmbeddedWorkerDeps['boot']>()
      .mockResolvedValueOnce(broken)
      .mockResolvedValue(healthy);
    const status = new EmbeddedWorkerStatus();
    const { deps, logError, scheduled } = depsWith(boot);

    await expect(startEmbeddedWorker({ startWorker: true }, status, deps)).resolves.toBe(false);

    expect(close).toHaveBeenCalledTimes(1);
    expect(status.state).toBe('failed');
    expect(logError.mock.calls[0]?.[1]).toBe(failure);

    await runRetry(scheduled);

    expect(status.state).toBe('running');
    expect(close).toHaveBeenCalledTimes(1);
    expect(healthy.close).not.toHaveBeenCalled();
  });

  it('still reports the start failure when closing the unusable worker fails too', async () => {
    const failure = new Error('shutdown hooks could not be enabled');
    const closeFailure = new Error('close failed');
    const broken = createMock<INestApplicationContext>({
      enableShutdownHooks: () => {
        throw failure;
      },
      close: vi.fn<INestApplicationContext['close']>().mockRejectedValue(closeFailure),
    });
    const status = new EmbeddedWorkerStatus();
    const { deps, logError, scheduled } = depsWith(async () => broken);

    await expect(startEmbeddedWorker({ startWorker: true }, status, deps)).resolves.toBe(false);

    expect(logError.mock.calls).toEqual([
      ['Closing the embedded worker after a failed start failed', closeFailure],
      [
        'Embedded worker failed to start (attempt 1); the API keeps serving, next attempt in 5000 ms',
        failure,
      ],
    ]);
    expect(scheduled.map((entry) => entry.delayMs)).toEqual([5_000]);
  });

  it('is not ready while the first start is still in flight', async () => {
    const status = new EmbeddedWorkerStatus();
    const { deps } = depsWith(() => new Promise<INestApplicationContext>(() => undefined));

    void startEmbeddedWorker({ startWorker: true }, status, deps);

    expect(status.state).toBe('starting');
    expect(status.ready).toBe(false);
  });

  it('a failed start resolves false instead of rejecting, logs the error and reports not ready', async () => {
    const failure = new Error('connect ECONNREFUSED redis');
    const boot = vi.fn<EmbeddedWorkerDeps['boot']>().mockRejectedValue(failure);
    const status = new EmbeddedWorkerStatus();
    const { deps, log, logError, scheduled } = depsWith(boot);

    await expect(startEmbeddedWorker({ startWorker: true }, status, deps)).resolves.toBe(false);

    expect(status.state).toBe('failed');
    expect(status.ready).toBe(false);
    expect(log).not.toHaveBeenCalled();
    expect(logError.mock.calls).toEqual([
      [
        'Embedded worker failed to start (attempt 1); the API keeps serving, next attempt in 5000 ms',
        failure,
      ],
    ]);
    expect(scheduled.map((entry) => entry.delayMs)).toEqual([5_000]);
  });

  it('retries with growing delays and becomes ready once a start succeeds', async () => {
    const context = createMock<INestApplicationContext>();
    const boot = vi
      .fn<EmbeddedWorkerDeps['boot']>()
      .mockRejectedValueOnce(new Error('first'))
      .mockRejectedValueOnce(new Error('second'))
      .mockRejectedValueOnce(new Error('third'))
      .mockResolvedValue(context);
    const status = new EmbeddedWorkerStatus();
    const { deps, log, scheduled } = depsWith(boot);
    const delays: number[] = [];

    await startEmbeddedWorker({ startWorker: true }, status, deps);
    while (scheduled.length > 0) {
      delays.push(scheduled[0]?.delayMs ?? -1);
      await runRetry(scheduled);
    }

    expect(delays).toEqual([5_000, 15_000, 60_000]);
    expect(boot).toHaveBeenCalledTimes(4);
    expect(context.enableShutdownHooks).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(status.state).toBe('running');
    expect(status.ready).toBe(true);
  });

  it('keeps retrying at the last delay for as long as the start fails', async () => {
    const boot = vi.fn<EmbeddedWorkerDeps['boot']>().mockRejectedValue(new Error('down'));
    const status = new EmbeddedWorkerStatus();
    const { deps, scheduled } = depsWith(boot);
    const delays: number[] = [];

    await startEmbeddedWorker({ startWorker: true }, status, deps);
    while (delays.length < 6) {
      delays.push(scheduled[0]?.delayMs ?? -1);
      await runRetry(scheduled);
    }

    expect(delays).toEqual([5_000, 15_000, 60_000, 300_000, 300_000, 300_000]);
    expect(boot).toHaveBeenCalledTimes(7);
    expect(scheduled).toHaveLength(1);
    expect(status.state).toBe('failed');
  });

  it('a worker whose shutdown hooks cannot be enabled counts as a failed start', async () => {
    const context = createMock<INestApplicationContext>({
      enableShutdownHooks: () => {
        throw new Error('hooks');
      },
    });
    const status = new EmbeddedWorkerStatus();
    const { deps, scheduled } = depsWith(async () => context);

    await expect(startEmbeddedWorker({ startWorker: true }, status, deps)).resolves.toBe(false);

    expect(status.state).toBe('failed');
    expect(scheduled).toHaveLength(1);
  });
});

describe('workerStartRetryDelayMs', () => {
  it.each([
    [1, 5_000],
    [2, 15_000],
    [3, 60_000],
    [4, 300_000],
    [50, 300_000],
    [0, 5_000],
  ])('after %s failed attempt(s) waits %s ms', (failedAttempts, delayMs) => {
    expect(workerStartRetryDelayMs(failedAttempts)).toBe(delayMs);
  });

  it('never waits longer than five minutes', () => {
    expect(Math.max(...WORKER_START_RETRY_DELAYS_MS)).toBe(300_000);
  });
});
