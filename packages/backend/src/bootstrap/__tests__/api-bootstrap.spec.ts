import { describe, it, expect, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { INestApplicationContext, LoggerService } from '@nestjs/common';
import { bootstrapApi } from '../api-bootstrap.js';
import type { EmbeddedWorkerState } from '../../infrastructure/observability/worker-status.js';

function makeRun(startWorker: boolean) {
  const events: string[] = [];
  const reported: EmbeddedWorkerState[] = [];
  const logger = createMock<LoggerService>();
  const listen = vi.fn(async () => {
    events.push(`listen:${reported.at(-1)?.status}`);
  });
  const run = bootstrapApi({
    loadConfig: () => {
      events.push('config');

      return { port: 4100, startWorker };
    },
    initObservability: () => {
      events.push('observability');

      return logger;
    },
    createApp: async () => {
      events.push('app');

      return { listen };
    },
    workerDeps: () => ({
      boot: async () => {
        events.push('worker-boot');

        return createMock<INestApplicationContext>();
      },
      log: vi.fn(),
      workersRunning: () => true,
      report: (state) => reported.push(state),
    }),
    report: (state) => reported.push(state),
  });

  return { run, events, reported, listen, logger };
}

describe('bootstrapApi (the only boot path of main.ts)', () => {
  it('loads config, inits observability, builds the app, reports starting, opens 0.0.0.0, then boots the worker', async () => {
    const { run, events, listen, logger } = makeRun(true);

    await expect(run).resolves.toBe(true);

    expect(events).toEqual(['config', 'observability', 'app', 'listen:starting', 'worker-boot']);
    expect(listen).toHaveBeenCalledExactlyOnceWith(4100, '0.0.0.0');
    expect(logger.log).toHaveBeenCalledWith({ event: 'api_listening', port: 4100 }, 'Bootstrap');
  });

  it('reports disabled before the port opens and never boots a worker when START_WORKER=false', async () => {
    const { run, events } = makeRun(false);

    await expect(run).resolves.toBe(false);

    expect(events).toEqual(['config', 'observability', 'app', 'listen:disabled']);
  });
});
