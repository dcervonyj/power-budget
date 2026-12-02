import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from '../../app.module.js';
import { SentryExceptionFilter } from '../../infrastructure/sentry/SentryExceptionFilter.js';

export const TEST_JWT_SECRET = 'integration-test-jwt-secret';

/**
 * Boots the real AppModule on the Fastify adapter against the containers
 * (DATABASE_URL / REDIS_URL must already be set, see startContainers()).
 * Tests talk to it with `app.inject(...)`; no port is opened.
 */
export async function createTestApp(
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<NestFastifyApplication> {
  process.env['JWT_SECRET'] = TEST_JWT_SECRET;
  process.env['KEK_BASE64'] ??= Buffer.alloc(32).toString('base64');
  process.env['RESEND_API_KEY'] ??= 're_test_placeholder';
  process.env['APP_BASE_URL'] ??= 'http://localhost:3000';

  // `env` overrides (a production-mode boot, say; `undefined` unsets a variable) only apply while the app boots: AppConfig
  // is read during init, so the process env is restored right after.
  const previous = Object.fromEntries(Object.keys(env).map(keyAndValue));
  restoreEnv(env);
  try {
    const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
      logger: ['error', 'warn'],
    });
    app.useGlobalFilters(new SentryExceptionFilter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    return app;
  } finally {
    restoreEnv(previous);
  }
}

function keyAndValue(key: string): [string, string | undefined] {
  return [key, process.env[key]];
}

function restoreEnv(previous: Readonly<Record<string, string | undefined>>): void {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
