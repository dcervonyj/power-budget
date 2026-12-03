import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import {
  Injectable,
  Module,
  type INestApplicationContext,
  type OnModuleInit,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { startContainers, stopContainers } from './setup.js';
import { createTestApp } from './app.js';
import {
  createWorkerBoot,
  startEmbeddedWorker,
  type EmbeddedWorkerDeps,
} from '../../bootstrap/embedded-worker.js';
import { EmbeddedWorkerStatus } from '../../health/EmbeddedWorkerStatus.js';

const dependency = { reachable: false };

function connectToDependency(): string {
  if (!dependency.reachable) {
    throw new Error('connect ECONNREFUSED 127.0.0.1:6379');
  }

  return 'connected';
}

/**
 * Stands in for a worker module whose dependency (Redis, Postgres) is down at start. The
 * failure is in a provider factory: that is the phase where Nest's default exits the process.
 */
@Module({ providers: [{ provide: 'DEPENDENCY', useFactory: connectToDependency }] })
class FlakyWorkerModule {}

/** A failure one phase later, in a lifecycle hook: Nest rethrows it whatever abortOnError is. */
@Injectable()
class FailsOnInit implements OnModuleInit {
  onModuleInit(): void {
    throw new Error('queue worker could not start');
  }
}

@Module({ providers: [FailsOnInit] })
class FailsOnInitWorkerModule {}

/** Stands in for process.exit: the test process must survive, and the call is recorded by the spy. */
function refuseToExit(): never {
  throw new Error('process.exit was called');
}

interface Probe {
  readonly status: number;
  readonly body: unknown;
}

/**
 * OPS-002 / deep-review M8: the real AppModule listens on a real port, then the worker
 * context (a real NestFactory.createApplicationContext) fails to start.
 */
describe('embedded worker start failure with the API already listening', () => {
  let app: NestFastifyApplication;
  let baseUrl: string;
  const workers: INestApplicationContext[] = [];

  async function probe(path: string): Promise<Probe> {
    const response = await fetch(`${baseUrl}${path}`);

    return { status: response.status, body: await response.json() };
  }

  beforeAll(async () => {
    await startContainers();
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    dependency.reachable = false;
  });

  afterAll(async () => {
    for (const worker of workers) {
      await worker.close();
    }
    await app?.close();
    await stopContainers();
  });

  it('reports ready before any worker is requested (START_WORKER=false)', async () => {
    await startEmbeddedWorker({ startWorker: false }, app.get(EmbeddedWorkerStatus));

    expect(await probe('/health/ready')).toMatchObject({
      status: 200,
      body: { status: 'ready', worker: 'disabled' },
    });
  });

  it('keeps the API answering, reports not ready, and recovers on the retry', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(refuseToExit);
    const scheduled: { run: () => void; delayMs: number }[] = [];
    const logError = vi.fn<EmbeddedWorkerDeps['logError']>();
    const boot = createWorkerBoot(async () => FlakyWorkerModule);
    const deps: EmbeddedWorkerDeps = {
      boot: async () => {
        const worker = await boot();
        workers.push(worker);

        return worker;
      },
      log: () => undefined,
      logError,
      schedule: (run, delayMs) => void scheduled.push({ run, delayMs }),
    };
    const status = app.get(EmbeddedWorkerStatus);

    const started = await startEmbeddedWorker({ startWorker: true }, status, deps);

    expect(started).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError.mock.calls[0]?.[0]).toBe(
      'Embedded worker failed to start (attempt 1); the API keeps serving, next attempt in 5000 ms',
    );
    expect(logError.mock.calls[0]?.[1]).toMatchObject({
      message: 'connect ECONNREFUSED 127.0.0.1:6379',
    });
    expect(scheduled.map((entry) => entry.delayMs)).toEqual([5_000]);
    // Liveness stays 200 (Render must not restart the API); readiness says why it is degraded.
    expect(await probe('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    expect(await probe('/health/ready')).toMatchObject({
      status: 503,
      body: { status: 'not_ready', worker: 'failed' },
    });

    // The dependency comes back; the scheduled retry starts the worker.
    dependency.reachable = true;
    scheduled.shift()?.run();
    await vi.waitFor(() => expect(status.state).toBe('running'));

    expect(exit).not.toHaveBeenCalled();
    expect(scheduled).toEqual([]);
    expect(workers).toHaveLength(1);
    expect(await probe('/health/ready')).toMatchObject({
      status: 200,
      body: { status: 'ready', worker: 'running' },
    });
    expect(await probe('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
  });

  it('a failure in a lifecycle hook of the worker is survived the same way', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(refuseToExit);
    const scheduled: number[] = [];
    const status = app.get(EmbeddedWorkerStatus);

    const started = await startEmbeddedWorker({ startWorker: true }, status, {
      boot: createWorkerBoot(async () => FailsOnInitWorkerModule),
      log: () => undefined,
      logError: () => undefined,
      schedule: (_run, delayMs) => void scheduled.push(delayMs),
    });

    expect(started).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(scheduled).toEqual([5_000]);
    expect(await probe('/health')).toMatchObject({ status: 200 });
    expect(await probe('/health/ready')).toMatchObject({
      status: 503,
      body: { status: 'not_ready', worker: 'failed' },
    });
  });

  it("Nest's default (abortOnError) exits the process on the provider failure", async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(refuseToExit);
    // With the exit refused, Nest falls through to process.abort(), which would kill the test fork.
    const abort = vi.spyOn(process, 'abort').mockImplementation(refuseToExit);

    await expect(
      NestFactory.createApplicationContext(FlakyWorkerModule, { logger: false }),
    ).rejects.toThrow('process.exit was called');

    expect(exit).toHaveBeenCalledWith(1);
    expect(abort).toHaveBeenCalledTimes(1);
  });
});
