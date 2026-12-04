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
  workerStartRetryDelayMs,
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

/** Stands in for a queue worker or connection: open from construction until a shutdown hook. */
class TrackedResource {
  static readonly open = new Set<TrackedResource>();
  readonly hooks: string[] = [];

  constructor(readonly name: string) {
    TrackedResource.open.add(this);
  }

  onModuleDestroy(): void {
    this.hooks.push('onModuleDestroy');
  }

  async onApplicationShutdown(): Promise<void> {
    this.hooks.push('onApplicationShutdown');
    TrackedResource.open.delete(this);
  }
}

const built: TrackedResource[] = [];

function openResource(name: string): TrackedResource {
  const resource = new TrackedResource(name);
  built.push(resource);

  return resource;
}

/** The connection is built first, then the provider that depends on it fails. */
@Module({
  providers: [
    { provide: 'CONNECTION', useFactory: () => openResource('connection') },
    {
      provide: 'QUEUE_WORKER',
      useFactory: (): never => {
        throw new Error('queue worker could not be built');
      },
      inject: ['CONNECTION'],
    },
    {
      // Never built (its dependency failed): its hooks must not run on a bare prototype.
      provide: 'DEPENDANT',
      useFactory: () => openResource('dependant'),
      inject: ['QUEUE_WORKER'],
    },
  ],
})
class LeakyProviderWorkerModule {}

/** Everything is built, then a lifecycle hook fails after the resources were opened. */
@Module({
  providers: [
    { provide: 'CONNECTION', useFactory: () => openResource('connection') },
    { provide: 'QUEUE_WORKER', useFactory: () => openResource('queue worker') },
    FailsOnInit,
  ],
})
class LeakyInitWorkerModule {}

/** One resource whose shutdown hook fails; the other one must still be closed. */
@Module({
  providers: [
    { provide: 'CONNECTION', useFactory: () => openResource('connection') },
    {
      provide: 'STUCK',
      useValue: {
        onApplicationShutdown: (): never => {
          throw new Error('close failed');
        },
      },
    },
    FailsOnInit,
  ],
})
class StuckShutdownWorkerModule {}

/** A provider fails at once while an async one (and one that depends on it) is still being built. */
function openLater(name: string): Promise<TrackedResource> {
  return new Promise((resolve) => setTimeout(() => resolve(openResource(name)), 80));
}

@Module({
  providers: [
    {
      provide: 'FAILS_AT_ONCE',
      useFactory: (): never => {
        throw new Error('queue worker could not be built');
      },
    },
    { provide: 'SLOW_CONNECTION', useFactory: () => openLater('slow connection') },
    {
      provide: 'SLOW_DEPENDANT',
      useFactory: () => openLater('slow dependant'),
      inject: ['SLOW_CONNECTION'],
    },
  ],
})
class LateProviderWorkerModule {}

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
    TrackedResource.open.clear();
    built.length = 0;
  });

  async function failStarts(module: new () => unknown, attempts: number): Promise<unknown[][]> {
    const scheduled: (() => void)[] = [];
    const logError = vi.fn<EmbeddedWorkerDeps['logError']>();
    const status = app.get(EmbeddedWorkerStatus);
    const deps: EmbeddedWorkerDeps = {
      ...createWorkerBoot(async () => module, logError),
      workersRunning: () => true,
      log: () => undefined,
      logError,
      schedule: (run) => void scheduled.push(run),
    };

    await startEmbeddedWorker({ startWorker: true }, status, deps);
    for (const attempt of Array.from({ length: attempts - 1 }, (_unused, index) => index + 2)) {
      scheduled.shift()?.();
      await vi.waitFor(() =>
        expect(logError.mock.calls.map((call) => call[0])).toContain(
          `Embedded worker failed to start (attempt ${attempt}); the API keeps serving, next attempt in ${workerStartRetryDelayMs(attempt)} ms`,
        ),
      );
    }

    return logError.mock.calls;
  }

  describe('a failed start is disposed before the retry (review F1)', () => {
    it('closes what was built before a provider failed, on every attempt', async () => {
      await failStarts(LeakyProviderWorkerModule, 3);

      expect(built.map((resource) => resource.name)).toEqual([
        'connection',
        'connection',
        'connection',
      ]);
      expect(built.map((resource) => resource.hooks)).toEqual([
        ['onModuleDestroy', 'onApplicationShutdown'],
        ['onModuleDestroy', 'onApplicationShutdown'],
        ['onModuleDestroy', 'onApplicationShutdown'],
      ]);
      expect(TrackedResource.open.size).toBe(0);
    });

    it('closes what was started before a lifecycle hook failed, on every attempt', async () => {
      await failStarts(LeakyInitWorkerModule, 3);

      expect(built).toHaveLength(6);
      expect(built.map((resource) => resource.hooks)).toEqual(
        built.map(() => ['onModuleDestroy', 'onApplicationShutdown']),
      );
      expect(TrackedResource.open.size).toBe(0);
    });

    it('a shutdown hook that fails is logged and does not stop the other closes', async () => {
      const logged = await failStarts(StuckShutdownWorkerModule, 1);

      expect(logged.map((call) => call[0])).toEqual([
        'onApplicationShutdown of Object failed while disposing a failed start',
        'Embedded worker failed to start (attempt 1); the API keeps serving, next attempt in 5000 ms',
      ]);
      expect(TrackedResource.open.size).toBe(0);
      expect(await probe('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    });

    it('closes providers that finish building after the start failed (review F3)', async () => {
      await failStarts(LateProviderWorkerModule, 2);
      await vi.waitFor(() => expect(built).toHaveLength(4));
      await vi.waitFor(() => expect(TrackedResource.open.size).toBe(0));

      expect(built.map((resource) => resource.name).sort()).toEqual([
        'slow connection',
        'slow connection',
        'slow dependant',
        'slow dependant',
      ]);
      expect(built.map((resource) => resource.hooks)).toEqual(
        built.map(() => ['onModuleDestroy', 'onApplicationShutdown']),
      );
      expect(TrackedResource.open.size).toBe(0);
    });
  });

  afterAll(async () => {
    for (const worker of workers) {
      await worker.close();
    }
    await app?.close();
    await stopContainers();
  });

  it('reports ready before any worker is requested (START_WORKER=false)', async () => {
    const status = app.get(EmbeddedWorkerStatus);

    await startEmbeddedWorker({ startWorker: false }, status, {
      boot: () => Promise.reject(new Error('no worker is booted when START_WORKER is false')),
      workersRunning: () => true,
      log: () => undefined,
      logError: () => undefined,
      schedule: () => undefined,
    });

    expect(status.state).toBe('disabled');
    expect(status.ready).toBe(true);
    expect(await probe('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    expect(await probe('/health/ready')).toMatchObject({
      status: 200,
      body: { status: 'ok', checks: { worker: 'disabled' } },
    });
  });

  it('keeps the API answering, reports not ready, and recovers on the retry', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(refuseToExit);
    const scheduled: { run: () => void; delayMs: number }[] = [];
    const logError = vi.fn<EmbeddedWorkerDeps['logError']>();
    const realBoot = createWorkerBoot(async () => FlakyWorkerModule, logError);
    const deps: EmbeddedWorkerDeps = {
      whenQuiet: realBoot.whenQuiet,
      boot: async () => {
        const worker = await realBoot.boot();
        workers.push(worker);

        return worker;
      },
      workersRunning: () => true,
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
    // Liveness stays 200 (Render must not restart the API); the worker signal says not ready.
    expect(await probe('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    expect(status.state).toBe('failed');
    expect(status.ready).toBe(false);
    expect(await probe('/health/ready')).toMatchObject({
      status: 503,
      body: { status: 'unavailable', checks: { worker: 'down' } },
    });

    // The dependency comes back; the scheduled retry starts the worker.
    dependency.reachable = true;
    scheduled.shift()?.run();
    await vi.waitFor(() => expect(status.state).toBe('running'));

    expect(exit).not.toHaveBeenCalled();
    expect(scheduled).toEqual([]);
    expect(workers).toHaveLength(1);
    expect(status.ready).toBe(true);
    expect(await probe('/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    expect(await probe('/health/ready')).toMatchObject({
      status: 200,
      body: { status: 'ok', checks: { worker: 'ok' } },
    });
  });

  it('a failure in a lifecycle hook of the worker is survived the same way', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(refuseToExit);
    const scheduled: number[] = [];
    const status = app.get(EmbeddedWorkerStatus);

    const started = await startEmbeddedWorker({ startWorker: true }, status, {
      ...createWorkerBoot(
        async () => FailsOnInitWorkerModule,
        () => undefined,
      ),
      workersRunning: () => true,
      log: () => undefined,
      logError: () => undefined,
      schedule: (_run, delayMs) => void scheduled.push(delayMs),
    });

    expect(started).toBe(false);
    expect(exit).not.toHaveBeenCalled();
    expect(scheduled).toEqual([5_000]);
    expect(await probe('/health')).toMatchObject({ status: 200 });
    expect(status.state).toBe('failed');
    expect(status.ready).toBe(false);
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
