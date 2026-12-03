import { describe, it, expect, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { INestApplicationContext } from '@nestjs/common';
import { listenThenStartWorker, startApiServer, startEmbeddedWorker } from '../embedded-worker.js';
import type { EmbeddedWorkerState } from '../../infrastructure/observability/worker-status.js';

function makeDeps(boot: () => Promise<INestApplicationContext>) {
  const reported: EmbeddedWorkerState[] = [];

  return {
    reported,
    deps: {
      boot: vi.fn(boot),
      log: vi.fn(),
      workersRunning: vi.fn().mockReturnValue(true),
      report: (state: EmbeddedWorkerState) => {
        reported.push(state);
      },
    },
  };
}

describe('startEmbeddedWorker', () => {
  it('does not load or boot the worker when START_WORKER=false and reports it disabled', async () => {
    const { deps, reported } = makeDeps(async () => createMock<INestApplicationContext>());

    const started = await startEmbeddedWorker({ startWorker: false }, deps);

    expect(started).toBe(false);
    expect(deps.boot).not.toHaveBeenCalled();
    expect(deps.log).not.toHaveBeenCalled();
    expect(reported).toEqual([{ status: 'disabled' }]);
  });

  it('boots the worker once and enables shutdown hooks when START_WORKER=true', async () => {
    const context = createMock<INestApplicationContext>();
    const { deps } = makeDeps(async () => context);

    const started = await startEmbeddedWorker({ startWorker: true }, deps);

    expect(started).toBe(true);
    expect(deps.boot).toHaveBeenCalledTimes(1);
    expect(context.enableShutdownHooks).toHaveBeenCalledTimes(1);
    expect(deps.log).toHaveBeenCalledWith(
      'Embedded worker started (single-process free-tier topology)',
    );
  });

  it('reports starting, then running with a probe of the booted queue workers', async () => {
    const context = createMock<INestApplicationContext>();
    const { deps, reported } = makeDeps(async () => context);

    await startEmbeddedWorker({ startWorker: true }, deps);

    expect(reported.map((state) => state.status)).toEqual(['starting', 'running']);
    const running = reported[1];
    expect(running?.status === 'running' && running.probe()).toBe(true);
    expect(deps.workersRunning).toHaveBeenCalledWith(context);
    deps.workersRunning.mockReturnValue(false);
    expect(running?.status === 'running' && running.probe()).toBe(false);
  });

  it('reports failed and rethrows when the worker boot throws', async () => {
    const { deps, reported } = makeDeps(async () => {
      throw new Error('redis unreachable');
    });

    await expect(startEmbeddedWorker({ startWorker: true }, deps)).rejects.toThrow(
      'redis unreachable',
    );

    expect(reported).toEqual([{ status: 'starting' }, { status: 'failed' }]);
    expect(deps.log).not.toHaveBeenCalled();
  });
});

describe('listenThenStartWorker (the API start sequence)', () => {
  it.each([
    [true, 'starting'],
    [false, 'disabled'],
  ] as const)(
    'with START_WORKER=%s readiness already reads %s when the port opens, before the worker boots',
    async (startWorker, expected) => {
      const events: string[] = [];
      const { deps } = makeDeps(async () => {
        events.push('worker-boot');

        return createMock<INestApplicationContext>();
      });
      let atListen: string | undefined;
      const reported: EmbeddedWorkerState[] = [];
      const recording = {
        ...deps,
        report: (state: EmbeddedWorkerState) => {
          reported.push(state);
        },
      };

      await listenThenStartWorker({ startWorker }, recording, async () => {
        atListen = reported.at(-1)?.status;
        events.push('listen');
      });

      expect(atListen).toBe(expected);
      expect(events).toEqual(startWorker ? ['listen', 'worker-boot'] : ['listen']);
    },
  );
});

describe('startApiServer (the only place main.ts opens the port)', () => {
  it('opens the port on 0.0.0.0 after readiness reads starting, then boots the worker', async () => {
    const events: string[] = [];
    const { deps, reported } = makeDeps(async () => {
      events.push('worker-boot');

      return createMock<INestApplicationContext>();
    });
    const logger = { log: vi.fn(), error: vi.fn(), warn: vi.fn() };
    const app = {
      listen: vi.fn(async () => {
        events.push(`listen:${reported.at(-1)?.status}`);
      }),
    };

    await startApiServer(app, 4100, { startWorker: true }, deps, logger);

    expect(app.listen).toHaveBeenCalledExactlyOnceWith(4100, '0.0.0.0');
    expect(events).toEqual(['listen:starting', 'worker-boot']);
    expect(logger.log).toHaveBeenCalledWith({ event: 'api_listening', port: 4100 }, 'Bootstrap');
  });
});
