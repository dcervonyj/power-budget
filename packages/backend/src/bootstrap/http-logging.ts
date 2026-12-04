import { randomUUID } from 'node:crypto';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger as PinoLogger } from 'pino';
import type { AppConfig } from '../config/AppConfig.js';
import { requestContext } from '../infrastructure/observability/app-logger.js';
import { registerRouteTemplate, routeLabel } from '../infrastructure/observability/log-fields.js';

export const REQUEST_ID_HEADER = 'x-request-id';
/** Probed every few seconds by the uptime monitor and the platform: not logged per request. */
const UNLOGGED_ROUTES: ReadonlySet<string> = new Set(['/health', '/health/ready']);

/**
 * Always a new server-side UUID. A client `X-Request-Id` is never adopted: any value a client
 * may choose (a token, a session id) would be copied into every log line of the request.
 */
export function requestIdOf(): string {
  return randomUUID();
}

/**
 * The Fastify adapter with structured request logging (OPS-001): every request gets an id
 * (returned as `X-Request-Id` and added to each log line written while it is handled) and one
 * `request` line with the method, the route PATTERN, the status and the duration. The URL,
 * query string, headers, body and client address are never logged: they carry tokens
 * (magic links, invites) and personal data.
 */
export function createHttpAdapter(
  config: Pick<AppConfig, 'trustProxy'>,
  logger: PinoLogger,
): FastifyAdapter {
  const adapter = new FastifyAdapter({
    // request.ip (the per-IP rate-limit key) comes from X-Forwarded-For only for
    // the trusted proxy hops (TRUST_PROXY, default: private-range proxies).
    trustProxy: config.trustProxy,
    loggerInstance: logger,
    disableRequestLogging: true,
    genReqId: requestIdOf,
  });
  const fastify = adapter.getInstance();
  fastify.addHook('onRoute', registerRoute);
  fastify.addHook('onRequest', enterRequestContext);
  // Body parsing runs on stream callbacks and loses the async context: enter it again.
  fastify.addHook('preValidation', reenterRequestContext);
  fastify.addHook('onResponse', logRequest);

  return adapter;
}

function registerRoute(route: { readonly url: string }): void {
  registerRouteTemplate(route.url);
}

function enterRequestContext(request: FastifyRequest, reply: FastifyReply, done: () => void): void {
  void reply.header(REQUEST_ID_HEADER, request.id);
  requestContext.run({ reqId: request.id }, done);
}

function reenterRequestContext(
  request: FastifyRequest,
  _reply: FastifyReply,
  done: () => void,
): void {
  requestContext.run({ reqId: request.id }, done);
}

function logRequest(request: FastifyRequest, reply: FastifyReply, done: () => void): void {
  const route = routeLabel(request.routeOptions.url);
  if (!UNLOGGED_ROUTES.has(route)) {
    request.log.info(
      {
        method: request.method,
        route,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'request',
    );
  }
  done();
}
