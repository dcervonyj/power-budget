import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { DynamicModule, INestApplication, Provider, Type } from '@nestjs/common';
import { APP_CONFIG, parseAppConfig } from '../../config/AppConfig.js';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import * as jwt from 'jsonwebtoken';
import type { HouseholdId } from '@power-budget/core';
import { SentryExceptionFilter } from '../../infrastructure/sentry/SentryExceptionFilter.js';
import { SESSION_VERSION_READER } from '../../infrastructure/auth/session-version.js';
import { validationPipeProvider } from '../../presentation/http/validation.js';

/**
 * Minimal Nest + Fastify app for HTTP-level tests (no database, no Redis).
 * Requests go through Fastify `inject`, so routing, guards, param decorators
 * and status codes are exercised exactly as in production.
 */
export const HTTP_TEST_JWT_SECRET = 'http-test-jwt-secret-that-is-at-least-32-bytes';

export interface HttpTestAppOptions {
  readonly controllers: Type<unknown>[];
  readonly providers?: Provider[];
  readonly imports?: DynamicModule[];
  readonly env?: Record<string, string>;
}

/** The Nest app plus Fastify `inject`, without the Nest 10/11 typing clash on NestFastifyApplication. */
export class HttpTestApp {
  constructor(
    private readonly nestApp: INestApplication,
    private readonly fastify: FastifyInstance,
  ) {}

  inject(options: InjectOptions): Promise<LightMyRequestResponse> {
    return this.fastify.inject(options);
  }

  async close(): Promise<void> {
    await this.nestApp.close();
  }
}

export async function createHttpTestApp(options: HttpTestAppOptions): Promise<HttpTestApp> {
  const env = {
    NODE_ENV: 'test',
    JWT_SECRET: HTTP_TEST_JWT_SECRET,
    KEK_BASE64: Buffer.alloc(32).toString('base64'),
    ...options.env,
  };
  const moduleRef = await Test.createTestingModule({
    imports: options.imports ?? [],
    controllers: options.controllers,
    providers: [
      { provide: APP_CONFIG, useValue: parseAppConfig(env, 'api') },
      // Same global ValidationPipe as AppModule. Note: vitest (esbuild) emits no
      // decorator metadata, so DTO bodies are only validated where the pipe gets
      // an explicit metatype; full DTO validation is covered by test:integration.
      validationPipeProvider,
      // No database here: every subject is a live user at session version 0 (the claim bumps it).
      { provide: SESSION_VERSION_READER, useValue: { current: () => Promise.resolve(0) } },
      ...(options.providers ?? []),
    ],
  }).compile();

  const app = moduleRef.createNestApplication(new FastifyAdapter(), {
    rawBody: true,
    logger: false,
  });
  // Same error-to-status mapping as main.ts.
  app.useGlobalFilters(new SentryExceptionFilter());
  await app.init();
  const fastify: FastifyInstance = app.getHttpAdapter().getInstance();
  await fastify.ready();

  return new HttpTestApp(app, fastify);
}

/** `subject` is a plain string so a spec can sign a token whose subject is no user id. */
export function bearerFor(subject: string, householdId: HouseholdId | null): string {
  const token = jwt.sign({ sub: subject, householdId }, HTTP_TEST_JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '5m',
  });

  return `Bearer ${token}`;
}
