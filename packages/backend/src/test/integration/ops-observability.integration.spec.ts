import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { uuidv7 } from 'uuidv7';
import { DetectMissedSyncsUseCase } from '../../application/notifications/use-cases/DetectMissedSyncsUseCase.js';
import { EnqueueNotificationUseCase } from '../../application/notifications/use-cases/EnqueueNotificationUseCase.js';
import type { AlertFieldValue, OpsMetrics } from '../../domain/observability/ports.js';
import { HealthService } from '../../health/health.service.js';
import { DrizzleNotificationOutbox } from '../../infrastructure/notifications/DrizzleNotificationOutbox.js';
import { DrizzleNotificationRepository } from '../../infrastructure/notifications/DrizzleNotificationRepository.js';
import { OPS_METRICS } from '../../infrastructure/observability/ObservabilityModule.js';
import { setEmbeddedWorkerState } from '../../infrastructure/observability/worker-status.js';
import {
  getSharedQueueConnection,
  releaseSharedQueueConnection,
} from '../../infrastructure/queue/redis-connection.js';
import { createTestApp } from './app.js';
import { ISO_UTC_PATTERN } from './test-helpers.js';
import { getDb, getPool, resetState, startContainers, stopContainers } from './setup.js';

const METRICS_TOKEN = 'integration-metrics-token-0123456789abcdef';
const DEAD_POSTGRES = 'postgresql://nobody:nothing@127.0.0.1:1/none';
const DEAD_REDIS = 'redis://127.0.0.1:1';
const NOW = new Date('2026-12-03T06:30:00.000Z');
const HOUR_MS = 3_600_000;

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * HOUR_MS);
}

/** OPS-001: readiness, protected counters and the missed-sync alert against real Postgres and Redis. */
describe('Ops observability (real app, Postgres, Redis)', () => {
  let app: NestFastifyApplication;
  let redisUrl: string;

  beforeAll(async () => {
    redisUrl = (await startContainers()).redisUrl;
    app = await createTestApp({ METRICS_TOKEN });
  });

  beforeEach(async () => {
    await resetState();
  });

  afterEach(() => {
    setEmbeddedWorkerState({ status: 'disabled' });
  });

  afterAll(async () => {
    await app?.close();
    await stopContainers();
  });

  describe('GET /health/ready', () => {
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
      setEmbeddedWorkerState({ status: 'running', probe: () => true });

      const res = await app.inject({ method: 'GET', url: '/health/ready' });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'ok', checks: { worker: 'ok' } });
    });

    it.each([
      ['failed to boot', { status: 'failed' } as const],
      ['lost a queue worker', { status: 'running', probe: () => false } as const],
    ])(
      'answers 503 when the embedded worker %s, while liveness stays 200',
      async (_label, state) => {
        setEmbeddedWorkerState(state);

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

    it('reads an unreachable Postgres as down (real pg client)', async () => {
      const deadPool = new Pool({ connectionString: DEAD_POSTGRES, connectionTimeoutMillis: 1500 });
      const deadDb = drizzle(deadPool);
      try {
        const readiness = await new HealthService({
          database: () => deadDb.execute(sql`select 1`),
          redis: () => getSharedQueueConnection(redisUrl, 'api').ping(),
          worker: () => ({ status: 'disabled' }),
        }).ready();

        expect(readiness.status).toBe('unavailable');
        expect(readiness.checks).toEqual({ database: 'down', redis: 'ok', worker: 'disabled' });
      } finally {
        await deadPool.end();
      }
    });

    it('reads an unreachable Redis as down within the probe timeout (real queue connection)', async () => {
      const started = Date.now();
      try {
        const readiness = await new HealthService({
          database: () => getDb().execute(sql`select 1`),
          redis: () => getSharedQueueConnection(DEAD_REDIS, 'api').ping(),
          worker: () => ({ status: 'disabled' }),
        }).ready();

        expect(readiness.status).toBe('unavailable');
        expect(readiness.checks).toEqual({ database: 'ok', redis: 'down', worker: 'disabled' });
        expect(Date.now() - started).toBeLessThan(3000);
      } finally {
        await releaseSharedQueueConnection(DEAD_REDIS, 'api');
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

  describe('missed-sync detection', () => {
    const ann = uuidv7();
    const household = uuidv7();
    // UUIDv7 ids sort by creation, which is the order the repository returns.
    const fresh = uuidv7();
    const staleSuccess = uuidv7();
    const neverSynced = uuidv7();
    const justConnected = uuidv7();
    const needsReauth = uuidv7();

    async function connection(id: string, createdAt: Date, status = 'active'): Promise<void> {
      await getPool().query(
        `INSERT INTO bank_connections (id, household_id, user_id, provider, bank_id, status, created_at)
         VALUES ($1, $2, $3, 'enable_banking', 'PKO', $4, $5)`,
        [id, household, ann, status, createdAt],
      );
    }

    async function syncRun(connectionId: string, status: string, finishedAt: Date): Promise<void> {
      await getPool().query(
        `INSERT INTO sync_runs (id, connection_id, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $4)`,
        [uuidv7(), connectionId, status, finishedAt],
      );
    }

    beforeEach(async () => {
      await getPool().query(
        `INSERT INTO users (id, email, display_name) VALUES ($1, 'ann@example.com', 'Ann')`,
        [ann],
      );
      await getPool().query(
        `INSERT INTO households (id, name, base_currency) VALUES ($1, 'h', 'PLN')`,
        [household],
      );
      await connection(fresh, hoursAgo(72));
      await syncRun(fresh, 'success', hoursAgo(30));
      await syncRun(fresh, 'success', hoursAgo(2));
      await connection(staleSuccess, hoursAgo(72));
      await syncRun(staleSuccess, 'success', hoursAgo(30));
      await syncRun(staleSuccess, 'failed', hoursAgo(1));
      await connection(neverSynced, hoursAgo(72));
      await syncRun(neverSynced, 'failed', hoursAgo(1));
      await connection(justConnected, hoursAgo(1));
      await connection(needsReauth, hoursAgo(72), 'reauth_required');
    });

    function makeUseCase(alerts: [string, Readonly<Record<string, AlertFieldValue>>][]) {
      const outbox = new DrizzleNotificationOutbox(
        getDb(),
        { schedule: async () => undefined },
        { next: () => uuidv7() },
        { now: () => NOW },
      );

      return new DetectMissedSyncsUseCase(
        new DrizzleNotificationRepository(getDb()),
        new EnqueueNotificationUseCase(outbox),
        { alert: (event, fields) => alerts.push([event, fields]) },
        { now: () => NOW },
      );
    }

    it('finds active connections without a success in the window, including one never synced', async () => {
      const stale = await new DrizzleNotificationRepository(getDb()).findStaleConnections(
        hoursAgo(24),
      );

      expect(stale).toEqual([
        {
          connectionId: staleSuccess,
          householdId: household,
          userId: ann,
          displayName: 'Ann',
          provider: 'enable_banking',
          bankId: 'PKO',
          lastSuccessAt: hoursAgo(30),
          emailBouncing: false,
        },
        {
          connectionId: neverSynced,
          householdId: household,
          userId: ann,
          displayName: 'Ann',
          provider: 'enable_banking',
          bankId: 'PKO',
          lastSuccessAt: null,
          emailBouncing: false,
        },
      ]);
    });

    it('alerts on every check and queues one owner email per connection per day', async () => {
      const alerts: [string, Readonly<Record<string, AlertFieldValue>>][] = [];
      const useCase = makeUseCase(alerts);

      const first = await useCase.execute();
      const second = await useCase.execute();

      expect([first, second]).toEqual([2, 2]);
      expect(
        alerts.map(([event, fields]) => [event, fields['connectionId'], fields['lastSuccessAt']]),
      ).toEqual([
        ['missed_sync', staleSuccess, hoursAgo(30).toISOString()],
        ['missed_sync', neverSynced, null],
        ['missed_sync', staleSuccess, hoursAgo(30).toISOString()],
        ['missed_sync', neverSynced, null],
      ]);
      const queued = await getPool().query(
        `SELECT recipient_user_id, kind, dedupe_key, payload FROM notifications_outbox ORDER BY dedupe_key`,
      );
      expect(queued.rows).toEqual(
        [staleSuccess, neverSynced].sort().map((id) => ({
          recipient_user_id: ann,
          kind: 'sync_missed',
          dedupe_key: `${id}:missed-sync:2026-12-03`,
          payload: { name: 'Ann', connectionName: 'PKO', windowHours: 24 },
        })),
      );
    });

    it('queues nothing once the stale connection syncs again', async () => {
      await syncRun(staleSuccess, 'success', hoursAgo(0.5));
      await syncRun(neverSynced, 'success', hoursAgo(0.5));
      const alerts: [string, Readonly<Record<string, AlertFieldValue>>][] = [];

      const found = await makeUseCase(alerts).execute();

      expect(found).toBe(0);
      expect(alerts).toEqual([]);
      expect((await getPool().query(`SELECT id FROM notifications_outbox`)).rows).toEqual([]);
    });
  });
});
