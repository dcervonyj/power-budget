import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { LoggerService } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { OpsMetrics } from '../../domain/observability/ports.js';
import { OPS_METRICS } from '../../infrastructure/observability/ObservabilityModule.js';
import { EmbeddedWorkerStatus } from '../../health/EmbeddedWorkerStatus.js';
import { bootstrapApi } from '../../bootstrap/api-bootstrap.js';
import { createTestApp } from './app.js';
import { ISO_UTC_PATTERN } from './test-helpers.js';
import { resetState, startContainers, stopContainers } from './setup.js';

const METRICS_TOKEN = 'integration-metrics-token-0123456789abcdef';
const DEAD_POSTGRES = 'postgresql://nobody:nothing@127.0.0.1:1/none';
const DEAD_REDIS = 'redis://127.0.0.1:1';

/** OPS-001: readiness and protected counters against real Postgres and Redis. */
describe('Ops observability (real app, Postgres, Redis)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    await startContainers();
    app = await createTestApp({ METRICS_TOKEN });
  });

  beforeEach(async () => {
    await resetState();
  });

  afterEach(() => {
    app.get(EmbeddedWorkerStatus).set('disabled');
  });

  afterAll(async () => {
    await app?.close();
    await stopContainers();
  });

  describe('GET /health/ready', () => {
    it.each([
      [true, 503, 'down'],
      [false, 200, 'disabled'],
    ] as const)(
      'boot sequence, START_WORKER=%s: the probe the moment the port opens answers %s (worker check %s: starting)',
      async (startWorker, status, worker) => {
        const atListen: { statusCode?: number; worker?: unknown } = {};
        const logger = createMock<LoggerService>();
        const config = { port: 4100, startWorker };

        await bootstrapApi({
          loadConfig: () => config,
          initObservability: () => logger,
          createApp: async () => ({
            workerStatus: app.get(EmbeddedWorkerStatus),
            listen: async () => {
              const res = await app.inject({ method: 'GET', url: '/health/ready' });
              atListen.statusCode = res.statusCode;
              atListen.worker = res.json().checks.worker;
            },
          }),
          workerDeps: () => ({
            boot: () => Promise.reject(new Error('worker boot is not under test')),
            log: () => undefined,
            logError: () => undefined,
            workersRunning: () => true,
            schedule: () => undefined,
          }),
        }).catch(() => false);

        expect(atListen).toEqual({ statusCode: status, worker });
      },
    );

    it('answers 200 with every check when Postgres and Redis answer', async () => {
      const res = await app.inject({ method: 'GET', url: '/health/ready' });

      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.json()).toEqual({
        status: 'ok',
        ts: expect.stringMatching(ISO_UTC_PATTERN),
        checks: { database: 'ok', redis: 'ok', worker: 'disabled' },
      });
    });

    it('answers 200 with a running embedded worker', async () => {
      app.get(EmbeddedWorkerStatus).set('running', () => true);

      const res = await app.inject({ method: 'GET', url: '/health/ready' });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'ok', checks: { worker: 'ok' } });
    });

    it.each([
      ['failed to boot', 'failed', undefined],
      ['lost a queue worker', 'running', () => false],
    ] as const)(
      'answers 503 when the embedded worker %s, while liveness stays 200',
      async (_label, state, probe) => {
        app.get(EmbeddedWorkerStatus).set(state, probe);

        const ready = await app.inject({ method: 'GET', url: '/health/ready' });
        const live = await app.inject({ method: 'GET', url: '/health' });

        expect(ready.statusCode).toBe(503);
        expect(ready.json()).toEqual({
          status: 'unavailable',
          ts: expect.stringMatching(ISO_UTC_PATTERN),
          checks: { database: 'ok', redis: 'ok', worker: 'down' },
        });
        expect(live.statusCode).toBe(200);
        expect(live.json()).toEqual({ status: 'ok', ts: expect.stringMatching(ISO_UTC_PATTERN) });
      },
    );

    it('answers 503 through the endpoint with an unreachable Postgres (production probe wiring)', async () => {
      const broken = await createTestApp({ DATABASE_URL: DEAD_POSTGRES });
      try {
        const res = await broken.inject({ method: 'GET', url: '/health/ready' });

        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({
          status: 'unavailable',
          ts: expect.stringMatching(ISO_UTC_PATTERN),
          checks: { database: 'down', redis: 'ok', worker: 'disabled' },
        });
      } finally {
        await broken.close();
      }
    });

    it('answers 503 through the endpoint with an unreachable Redis, within the probe timeout', async () => {
      const broken = await createTestApp({ REDIS_URL: DEAD_REDIS });
      try {
        const started = Date.now();

        const res = await broken.inject({ method: 'GET', url: '/health/ready' });

        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({
          status: 'unavailable',
          ts: expect.stringMatching(ISO_UTC_PATTERN),
          checks: { database: 'ok', redis: 'down', worker: 'disabled' },
        });
        expect(Date.now() - started).toBeLessThan(3000);
      } finally {
        await broken.close();
      }
    });
  });

  describe('GET /internal/metrics', () => {
    it('does not exist without METRICS_TOKEN', async () => {
      const closed = await createTestApp({ METRICS_TOKEN: undefined });
      try {
        closed.get<OpsMetrics>(OPS_METRICS, { strict: false }).emailSend('ok');

        const res = await closed.inject({
          method: 'GET',
          url: '/internal/metrics',
          headers: { authorization: `Bearer ${METRICS_TOKEN}` },
        });

        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain('email_sends');
      } finally {
        await closed.close();
      }
    });

    it.each([
      ['no Authorization header', undefined],
      ['a wrong token', 'Bearer integration-metrics-token-0123456789abcdeX'],
      ['the token without the Bearer scheme', METRICS_TOKEN],
    ])('answers 401 and no counter for %s', async (_label, authorization) => {
      app.get<OpsMetrics>(OPS_METRICS, { strict: false }).emailSend('ok');

      const res = await app.inject({
        method: 'GET',
        url: '/internal/metrics',
        headers: authorization === undefined ? {} : { authorization },
      });

      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain('email_sends');
    });

    it('returns what was counted in Redis to the operator token', async () => {
      const metrics = app.get<OpsMetrics>(OPS_METRICS, { strict: false });
      metrics.syncRun('enable_banking', 'ok');
      metrics.syncRun('enable_banking', 'ok');
      metrics.syncRun('enable_banking', 'failed');
      metrics.syncRun('wise', 'ok');
      metrics.emailSend('ok');
      metrics.emailSend('failed');
      metrics.jobRetry('bank-sync');

      const res = await app.inject({
        method: 'GET',
        url: '/internal/metrics',
        headers: { authorization: `Bearer ${METRICS_TOKEN}` },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        ts: expect.stringMatching(ISO_UTC_PATTERN),
        counters: {
          'email_sends.failed': 1,
          'email_sends.ok': 1,
          'job_retries.bank-sync': 1,
          'sync_runs.enable_banking.failed': 1,
          'sync_runs.enable_banking.ok': 2,
          'sync_runs.wise.ok': 1,
        },
      });
    });

    it('returns no counters before anything was counted', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/internal/metrics',
        headers: { authorization: `Bearer ${METRICS_TOKEN}` },
      });

      expect(res.json()).toMatchObject({ counters: {} });
    });
  });
});
