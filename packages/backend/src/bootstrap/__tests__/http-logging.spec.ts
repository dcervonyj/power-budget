import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpAdapter } from '../http-logging.js';
import { createRootLogger, PinoNestLogger } from '../../infrastructure/observability/app-logger.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('createHttpAdapter request logging (real Fastify)', () => {
  const lines: Record<string, unknown>[] = [];
  const root = createRootLogger({
    level: 'info',
    role: 'api',
    destination: {
      write: (line: string) => {
        lines.push(JSON.parse(line));
      },
    },
  });
  const appLogger = new PinoNestLogger(root);
  const fastify: FastifyInstance = createHttpAdapter({ trustProxy: false }, root).getInstance();

  beforeAll(async () => {
    fastify.get('/health', async () => ({ status: 'ok' }));
    fastify.get('/auth/magic-link/:id', async () => {
      appLogger.log({ event: 'api_listening' }, 'HealthService');

      return {};
    });
    fastify.post('/transactions', async () => {
      appLogger.log({ event: 'worker_started' }, 'HealthService');

      return {};
    });
    await fastify.ready();
  });

  afterAll(async () => {
    await fastify.close();
  });

  function linesSince(start: number): Record<string, unknown>[] {
    return lines.slice(start);
  }

  it('gives a request an id, returns it and writes it on the handler and request lines', async () => {
    const start = lines.length;

    const res = await fastify.inject({
      method: 'GET',
      url: '/auth/magic-link/42?token=secret-magic-token',
      headers: { authorization: 'Bearer secret-access-token', cookie: 'refresh=secret-cookie' },
    });

    const reqId = res.headers['x-request-id'];
    expect(reqId).toMatch(UUID);
    expect(linesSince(start)).toEqual([
      expect.objectContaining({ msg: 'api_listening', context: 'HealthService', reqId }),
      {
        level: 'info',
        time: expect.stringMatching(/Z$/),
        service: 'power-budget-api',
        reqId,
        method: 'GET',
        route: '/auth/magic-link/:id',
        statusCode: 200,
        durationMs: expect.any(Number),
        msg: 'request',
      },
    ]);
    expect(JSON.stringify(linesSince(start))).not.toMatch(/secret|\/42/);
  });

  it('keeps the request id through body parsing and never logs the body', async () => {
    const start = lines.length;

    const res = await fastify.inject({
      method: 'POST',
      url: '/transactions',
      payload: { description: 'BLIK payment to Jan Kowalski', amountMinor: '1200' },
    });

    const reqId = res.headers['x-request-id'];
    expect(linesSince(start).map((line) => [line['msg'], line['reqId']])).toEqual([
      ['worker_started', reqId],
      ['request', reqId],
    ]);
    expect(JSON.stringify(linesSince(start))).not.toMatch(/Kowalski|1200/);
  });

  it.each([
    ['a well-formed token-like id', 'sessionToken0123456789abcdef'],
    ['a hyphenated id', 'mobile-7f3a9c21'],
    ['a malformed value', 'ann@example.com "injected": true'],
  ])(
    'never adopts a client X-Request-Id (%s): a new UUID is used and logged',
    async (_l, given) => {
      const start = lines.length;

      const res = await fastify.inject({
        method: 'GET',
        url: '/auth/magic-link/1',
        headers: { 'x-request-id': given },
      });

      expect(res.headers['x-request-id']).toMatch(UUID);
      expect(JSON.stringify(linesSince(start))).not.toContain(given);
    },
  );

  it('logs an unknown URL as unmatched, without the URL', async () => {
    const start = lines.length;

    await fastify.inject({ method: 'GET', url: '/invite/accept?token=secret-invite' });

    expect(linesSince(start)).toEqual([
      expect.objectContaining({ msg: 'request', route: 'unmatched', statusCode: 404 }),
    ]);
    expect(JSON.stringify(linesSince(start))).not.toContain('secret-invite');
  });

  it('does not log liveness probes', async () => {
    const start = lines.length;

    const res = await fastify.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(linesSince(start)).toEqual([]);
  });
});

describe('createHttpAdapter route label (real Fastify)', () => {
  const lines: Record<string, unknown>[] = [];
  const root = createRootLogger({
    level: 'info',
    role: 'api',
    destination: { write: (line: string) => lines.push(JSON.parse(line)) },
  });
  const fastify: FastifyInstance = createHttpAdapter({ trustProxy: false }, root).getInstance();

  beforeAll(async () => {
    fastify.get('/accounts/:id', async () => ({}));
    await fastify.ready();
  });

  afterAll(async () => {
    await fastify.close();
  });

  it('logs the matched template, never the id in the url', async () => {
    await fastify.inject({ method: 'GET', url: '/accounts/kowalski?name=kowalski' });

    expect(lines.at(-1)).toMatchObject({ msg: 'request', route: '/accounts/:id' });
    expect(JSON.stringify(lines)).not.toContain('kowalski');
  });

  it('logs unmatched for a url no route matched', async () => {
    await fastify.inject({ method: 'GET', url: '/kowalski' });

    expect(lines.at(-1)).toMatchObject({ msg: 'request', route: 'unmatched' });
    expect(JSON.stringify(lines)).not.toContain('kowalski');
  });
});
