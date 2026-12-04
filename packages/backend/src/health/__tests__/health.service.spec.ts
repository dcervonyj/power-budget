import { describe, it, expect } from 'vitest';
import { HealthService, type ReadinessProbes } from '../health.service.js';

const UP: ReadinessProbes = {
  database: async () => 1,
  redis: async () => 'PONG',
  worker: () => ({ state: 'running', workersRunning: true }),
};

function never(): Promise<unknown> {
  return new Promise(() => undefined);
}

describe('HealthService.ready', () => {
  it('is ok when the database, Redis and the embedded worker are up', async () => {
    const readiness = await new HealthService(UP).ready();

    expect(readiness.status).toBe('ok');
    expect(readiness.checks).toEqual({ database: 'ok', redis: 'ok', worker: 'ok' });
  });

  it('is ok without an embedded worker (a standalone worker serves the queues)', async () => {
    const readiness = await new HealthService({
      ...UP,
      worker: () => ({ state: 'disabled', workersRunning: true }),
    }).ready();

    expect(readiness.status).toBe('ok');
    expect(readiness.checks).toEqual({ database: 'ok', redis: 'ok', worker: 'disabled' });
  });

  it('is unavailable when only the database is down', async () => {
    const readiness = await new HealthService({
      ...UP,
      database: async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:5432');
      },
    }).ready();

    expect(readiness.status).toBe('unavailable');
    expect(readiness.checks).toEqual({ database: 'down', redis: 'ok', worker: 'ok' });
  });

  it('is unavailable when only Redis is down', async () => {
    const readiness = await new HealthService({
      ...UP,
      redis: async () => {
        throw new Error('Reached the max retries per request limit');
      },
    }).ready();

    expect(readiness.status).toBe('unavailable');
    expect(readiness.checks).toEqual({ database: 'ok', redis: 'down', worker: 'ok' });
  });

  it.each([
    ['still starting', { state: 'starting', workersRunning: true } as const],
    ['failed to boot', { state: 'failed', workersRunning: true } as const],
    ['running with a stopped queue worker', { state: 'running', workersRunning: false } as const],
  ])('is unavailable when only the embedded worker is %s', async (_label, state) => {
    const readiness = await new HealthService({ ...UP, worker: () => state }).ready();

    expect(readiness.status).toBe('unavailable');
    expect(readiness.checks).toEqual({ database: 'ok', redis: 'ok', worker: 'down' });
  });

  it('reads a dependency that does not answer in time as down instead of hanging', async () => {
    const readiness = await new HealthService({ ...UP, redis: never }, 20).ready();

    expect(readiness.status).toBe('unavailable');
    expect(readiness.checks).toEqual({ database: 'ok', redis: 'down', worker: 'ok' });
  });

  it('keeps liveness independent of every dependency', () => {
    const service = new HealthService({
      database: never,
      redis: never,
      worker: () => ({ state: 'failed', workersRunning: true }),
    });

    expect(service.check().status).toBe('ok');
  });
});
