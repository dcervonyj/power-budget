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
      appLogger.log('handled get', 'Handler');

      return {};
    });
    fastify.post('/transactions', async () => {
      appLogger.log('handled post', 'Handler');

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
      expect.objectContaining({ msg: 'handled get', context: 'Handler', reqId }),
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
      ['handled post', reqId],
      ['request', reqId],
    ]);
    expect(JSON.stringify(linesSince(start))).not.toMatch(/Kowalski|1200/);
  });

  it('keeps a well-formed client request id and replaces a malformed one', async () => {
    const kept = await fastify.inject({
      method: 'GET',
      url: '/auth/magic-link/1',
      headers: { 'x-request-id': 'mobile-7f3a9c21' },
    });
    const replaced = await fastify.inject({
      method: 'GET',
      url: '/auth/magic-link/1',
      headers: { 'x-request-id': 'ann@example.com "injected": true' },
    });

    expect(kept.headers['x-request-id']).toBe('mobile-7f3a9c21');
    expect(replaced.headers['x-request-id']).toMatch(UUID);
  });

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
