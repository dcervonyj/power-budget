import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Module } from '@nestjs/common';
import { EmbeddedWorkerStatus } from '../../health/EmbeddedWorkerStatus.js';
import {
  createWorkerBoot,
  startEmbeddedWorker,
  type EmbeddedWorkerDeps,
} from '../embedded-worker.js';
import { STUCK_PROVIDER_WARNING_MS } from '../failed-context-disposal.js';

const events: string[] = [];

/** Stands in for an open worker: opened by a slow factory, closed by the shutdown hook. */
class OpenWorker {
  onApplicationShutdown(): void {
    events.push('worker closed');
  }
}

function slowWorker(afterMs: number, outcome: 'resolve' | 'reject' | 'never'): Promise<OpenWorker> {
  return new Promise((resolve, reject) => {
    if (outcome === 'never') {
      return;
    }
    setTimeout(() => {
      if (outcome === 'reject') {
        reject(new Error('worker could not be opened'));

        return;
      }
      events.push('worker opened');
      resolve(new OpenWorker());
    }, afterMs);
  });
}

function moduleWith(afterMs: number, outcome: 'resolve' | 'reject' | 'never'): new () => unknown {
  @Module({
    providers: [
      {
        provide: 'FAILS_AT_ONCE',
        useFactory: (): never => {
          events.push('attempt started');
          throw new Error('queue worker could not be built');
        },
      },
      { provide: 'SLOW', useFactory: () => slowWorker(afterMs, outcome) },
    ],
  })
  class SlowWorkerModule {}

  return SlowWorkerModule;
}

function setup(module: new () => unknown): {
  status: EmbeddedWorkerStatus;
  logError: ReturnType<typeof vi.fn<EmbeddedWorkerDeps['logError']>>;
  start: Promise<boolean>;
} {
  const status = new EmbeddedWorkerStatus();
  const logError = vi.fn<EmbeddedWorkerDeps['logError']>();
  const deps: EmbeddedWorkerDeps = {
    ...createWorkerBoot(async () => module, logError),
    workersRunning: () => true,
    log: () => undefined,
    logError,
    schedule: (run, delayMs) => void setTimeout(run, delayMs),
  };

  return { status, logError, start: startEmbeddedWorker({ startWorker: true }, status, deps) };
}

describe('a retry never overlaps the previous attempt (review F5)', () => {
  beforeEach(() => {
    events.length = 0;
    vi.useFakeTimers({ toFake: ['setTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('(a) waits for a factory that resolves at 10 s, past the 5 s backoff, and its disposal', async () => {
    const { start } = setup(moduleWith(10_000, 'resolve'));
    await start;

    await vi.advanceTimersByTimeAsync(9_999);
    expect(events).toEqual(['attempt started']);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() =>
      expect(events).toEqual([
        'attempt started',
        'worker opened',
        'worker closed',
        'attempt started',
      ]),
    );
  });

  it('(b) retries after a factory that rejects at 10 s, not before', async () => {
    const { start } = setup(moduleWith(10_000, 'reject'));
    await start;

    await vi.advanceTimersByTimeAsync(9_999);
    expect(events).toEqual(['attempt started']);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(events).toEqual(['attempt started', 'attempt started']));
  });

  it('(c) a factory that never settles: no retry, one error logged, not ready', async () => {
    const { start, status, logError } = setup(moduleWith(0, 'never'));
    await start;

    await vi.advanceTimersByTimeAsync(STUCK_PROVIDER_WARNING_MS * 10);

    expect(events).toEqual(['attempt started']);
    expect(status.state).toBe('failed');
    expect(status.ready).toBe(false);
    const stuck = logError.mock.calls.filter((call) =>
      String(call[0]).includes('is still not built after'),
    );
    expect(stuck).toHaveLength(1);
  });
});
