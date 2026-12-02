import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
  type JWK,
} from 'jose';
import { generateSync } from 'otplib';
import * as jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../infrastructure/auth/RedisRefreshTokenStore.js';
import { startContainers, stopContainers, resetState, getPool } from './setup.js';
import { AppModule } from '../../app.module.js';
import { GOOGLE_JWKS } from '../../infrastructure/auth/JoseGoogleIdentityVerifier.js';
import { SentryExceptionFilter } from '../../infrastructure/sentry/SentryExceptionFilter.js';
import { householdIdFromAccessToken, registerVerified } from './test-helpers.js';

const CLIENT_ID = '123456-integration.apps.googleusercontent.com';
const ISSUER = 'https://accounts.google.com';
const PASSWORD = 'Str0ngPass!';

interface AuthResponse {
  userId: string;
  accessToken: string;
  refreshToken: string;
}

interface TokenOptions {
  readonly email?: string;
  readonly sub?: string;
  readonly nonce?: string | null;
  readonly emailVerified?: boolean;
  readonly hd?: string;
  readonly aud?: string;
  readonly exp?: string | number;
  readonly key?: CryptoKey;
}

/**
 * REQ-001: Google sign-in through the real AppModule (Postgres + Redis) with a locally
 * generated JWKS standing in for Google's keys.
 */
describe('Google sign-in (real app, local JWKS)', () => {
  let app: NestFastifyApplication;
  let signingKey: CryptoKey;
  let strangerKey: CryptoKey;

  beforeAll(async () => {
    await startContainers();
    const trusted = await generateKeyPair('RS256');
    strangerKey = (await generateKeyPair('RS256')).privateKey;
    signingKey = trusted.privateKey;
    const jwk: JWK = {
      ...(await exportJWK(trusted.publicKey)),
      kid: 'k1',
      alg: 'RS256',
      use: 'sig',
    };
    process.env['JWT_SECRET'] = 'integration-test-jwt-secret';
    process.env['KEK_BASE64'] ??= Buffer.alloc(32).toString('base64');
    process.env['RESEND_API_KEY'] ??= 're_test_placeholder';
    process.env['APP_BASE_URL'] ??= 'http://localhost:3000';
    process.env['GOOGLE_OAUTH_CLIENT_ID'] = CLIENT_ID;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GOOGLE_JWKS)
      .useValue(createLocalJWKSet({ keys: [jwk] }))
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
      logger: ['error', 'warn'],
    });
    app.useGlobalFilters(new SentryExceptionFilter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  beforeEach(async () => {
    await resetState();
  });

  afterAll(async () => {
    await app?.close();
    delete process.env['GOOGLE_OAUTH_CLIENT_ID'];
    await stopContainers();
  });

  async function newNonce(): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/auth/google/nonce' });
    expect(res.statusCode).toBe(200);

    return res.json<{ nonce: string }>().nonce;
  }

  function signToken(options: TokenOptions & { readonly nonce: string | null }): Promise<string> {
    const claims: Record<string, unknown> = {
      email: options.email ?? 'new.user@example.com',
      email_verified: options.emailVerified ?? true,
    };
    if (options.hd !== undefined) {
      claims['hd'] = options.hd;
    }
    if (options.nonce !== null) {
      claims['nonce'] = options.nonce;
    }

    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(options.aud ?? CLIENT_ID)
      .setSubject(options.sub ?? 'google-sub-new')
      .setIssuedAt()
      .setExpirationTime(options.exp ?? '10m')
      .sign(options.key ?? signingKey);
  }

  /** A token carrying a fresh server nonce unless `options.nonce` is given. */
  async function googleToken(options: TokenOptions = {}): Promise<string> {
    const nonce = options.nonce === undefined ? await newNonce() : options.nonce;

    return signToken({ ...options, nonce });
  }

  function googleLogin(idToken: string, totp?: string): Promise<LightMyRequestResponse> {
    return app.inject({
      method: 'POST',
      url: '/auth/google',
      payload: totp === undefined ? { idToken } : { idToken, totp },
    });
  }

  async function countUsers(email: string): Promise<number> {
    const result = await getPool().query<{ n: number }>(
      'SELECT count(*)::int AS n FROM users WHERE email = $1',
      [email],
    );

    return result.rows[0]?.n ?? 0;
  }

  async function register(email: string): Promise<AuthResponse> {
    const res = await registerVerified(app, { email, password: PASSWORD });
    expect(res.statusCode).toBe(201);

    return res.json<AuthResponse>();
  }

  it('reports Google sign-in as configured', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/google/config' });

    expect(res.json()).toEqual({ enabled: true, clientId: CLIENT_ID });
  });

  it('signs up a new user: verified email, household, Google link, working tokens', async () => {
    const res = await googleLogin(await googleToken());

    expect(res.statusCode).toBe(201);
    const body = res.json<AuthResponse>();
    expect(householdIdFromAccessToken(body.accessToken)).not.toBeNull();
    const row = await getPool().query(
      `SELECT u.email_verified_at, u.password_hash, a.provider_subject
       FROM users u JOIN auth_methods a ON a.user_id = u.id AND a.kind = 'google'
       WHERE u.email = $1`,
      ['new.user@example.com'],
    );
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].password_hash).toBeNull();
    expect(row.rows[0].email_verified_at).not.toBeNull();
    expect(row.rows[0].provider_subject).toBe('google-sub-new');
    const me = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: body.refreshToken },
    });
    expect(me.statusCode).toBe(201);
  });

  it('signs the same Google account in again without a second user', async () => {
    expect((await googleLogin(await googleToken())).statusCode).toBe(201);

    const again = await googleLogin(await googleToken());

    expect(again.statusCode).toBe(201);
    expect(await countUsers('new.user@example.com')).toBe(1);
  });

  it('links an existing user by verified email and signs them in', async () => {
    const registered = await register('linked@example.com');
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [
      registered.userId,
    ]);

    const res = await googleLogin(
      await googleToken({ email: 'linked@example.com', sub: 'sub-l', hd: 'example.com' }),
    );

    expect(res.statusCode).toBe(201);
    expect(res.json<AuthResponse>().userId).toBe(registered.userId);
    expect(await countUsers('linked@example.com')).toBe(1);
  });

  it('does not link a verified account by an email Google is not authoritative for', async () => {
    const registered = await register('resold@example.com');
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [
      registered.userId,
    ]);

    const res = await googleLogin(await googleToken({ email: 'resold@example.com', sub: 'sub-r' }));

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'google_account_link_unverified' });
    const links = await getPool().query('SELECT 1 FROM auth_methods WHERE user_id = $1', [
      registered.userId,
    ]);
    expect(links.rowCount).toBe(0);
  });

  it('keeps one Google subject per user when two sign-ins race', async () => {
    const registered = await register('race@example.com');
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [
      registered.userId,
    ]);
    const first = await googleToken({ email: 'race@example.com', sub: 'sub-a', hd: 'example.com' });
    const second = await googleToken({
      email: 'race@example.com',
      sub: 'sub-b',
      hd: 'example.com',
    });

    const results = await Promise.all([googleLogin(first), googleLogin(second)]);

    expect(results.filter((res) => res.statusCode === 201)).toHaveLength(1);
    const links = await getPool().query(
      "SELECT provider_subject FROM auth_methods WHERE user_id = $1 AND kind = 'google'",
      [registered.userId],
    );
    expect(links.rowCount).toBe(1);
  });

  it('pre-hijack: the real owner signing in with Google takes over an unverified password account', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'victim@example.com', password: PASSWORD },
    });
    expect(reg.statusCode).toBe(201);
    const userId = reg.json<{ userId: string }>().userId;
    await getPool().query(
      `INSERT INTO totp_secrets (user_id, encrypted_secret, verified_at) VALUES ($1, 'x', now())`,
      [userId],
    );

    const res = await googleLogin(
      await googleToken({ email: 'victim@example.com', sub: 'sub-v', hd: 'example.com' }),
    );

    expect(res.statusCode).toBe(201);
    const row = await getPool().query(
      `SELECT password_hash, email_verified_at,
              (SELECT count(*)::int FROM totp_secrets WHERE user_id = users.id) AS totp
       FROM users WHERE id = $1`,
      [userId],
    );
    expect(row.rows[0].password_hash).toBeNull();
    expect(row.rows[0].email_verified_at).not.toBeNull();
    expect(row.rows[0].totp).toBe(0);
    const attackerLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'victim@example.com', password: PASSWORD },
    });
    expect(attackerLogin.statusCode).toBe(401);
  });

  it('F2: the Google claim kills the refresh and access tokens the registrant held', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'sessions@example.com', password: PASSWORD },
    });
    const userId = reg.json<{ userId: string }>().userId;
    const redis = app.get<Redis>(REDIS_CLIENT, { strict: false });
    const legacyRefresh = randomBytes(32).toString('hex');
    await redis.set(
      `refresh:${createHash('sha256').update(legacyRefresh).digest('hex')}`,
      userId,
      'EX',
      3600,
    );
    const staleAccess = jwt.sign(
      { sub: userId, householdId: null, sv: 0 },
      'integration-test-jwt-secret',
      {
        algorithm: 'HS256',
        expiresIn: '15m',
      },
    );
    const me = (token: string): Promise<LightMyRequestResponse> =>
      app.inject({
        method: 'GET',
        url: '/users/me',
        headers: { authorization: `Bearer ${token}` },
      });
    expect((await me(staleAccess)).statusCode).toBe(200);

    const res = await googleLogin(
      await googleToken({ email: 'sessions@example.com', sub: 'sub-s', hd: 'example.com' }),
    );

    expect(res.statusCode).toBe(201);
    expect((await me(staleAccess)).statusCode).toBe(401);
    const refreshed = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: legacyRefresh },
    });
    expect(refreshed.statusCode).toBe(401);
    expect((await me(res.json<AuthResponse>().accessToken)).statusCode).toBe(200);
  });

  it('asks for TOTP when the user has it on, accepts it with the same token, then spends the nonce', async () => {
    const registered = await register('totp@example.com');
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [
      registered.userId,
    ]);
    const enrol = await app.inject({
      method: 'POST',
      url: '/auth/totp/enable',
      headers: { authorization: `Bearer ${registered.accessToken}` },
    });
    const secret = enrol.json<{ secret: string }>().secret;
    const verify = await app.inject({
      method: 'POST',
      url: '/auth/totp/verify',
      headers: { authorization: `Bearer ${registered.accessToken}` },
      payload: { code: generateSync({ secret }) },
    });
    expect(verify.statusCode).toBe(204);
    const token = await googleToken({ email: 'totp@example.com', sub: 'sub-t', hd: 'example.com' });

    const without = await googleLogin(token);
    expect(without.statusCode).toBe(403);
    expect(without.json()).toMatchObject({ code: 'requires_totp' });
    expect(without.body).not.toContain('accessToken');

    const wrong = await googleLogin(token, '000000');
    expect(wrong.statusCode).toBe(401);

    const next = generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + 30 });
    const ok = await googleLogin(token, next);
    expect(ok.statusCode).toBe(201);

    const replay = await googleLogin(
      token,
      generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + 60 }),
    );
    expect(replay.statusCode).toBe(400);
    expect(replay.json()).toMatchObject({ code: 'google_challenge_expired' });
  });

  it('rejects a replayed token (nonce is single use)', async () => {
    const token = await googleToken();
    expect((await googleLogin(token)).statusCode).toBe(201);

    const replay = await googleLogin(token);

    expect(replay.statusCode).toBe(400);
    expect(replay.json()).toMatchObject({ code: 'google_challenge_expired' });
  });

  it('rejects a token whose nonce this API never issued', async () => {
    const res = await googleLogin(await googleToken({ nonce: 'made-up-by-attacker' }));

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'google_challenge_expired' });
    expect(await countUsers('new.user@example.com')).toBe(0);
  });

  it('rejects a token without a nonce', async () => {
    const res = await googleLogin(await googleToken({ nonce: null }));

    expect(res.statusCode).toBe(401);
    expect(await countUsers('new.user@example.com')).toBe(0);
  });

  it('rejects a token with an invalid signature', async () => {
    const res = await googleLogin(await googleToken({ key: strangerKey }));

    expect(res.statusCode).toBe(401);
    expect(await countUsers('new.user@example.com')).toBe(0);
  });

  it('rejects a token for another audience (client id)', async () => {
    const res = await googleLogin(await googleToken({ aud: 'other.apps.googleusercontent.com' }));

    expect(res.statusCode).toBe(401);
    expect(await countUsers('new.user@example.com')).toBe(0);
  });

  it('rejects an expired token', async () => {
    const expired = Math.floor(Date.now() / 1000) - 3600;

    const res = await googleLogin(await googleToken({ exp: expired }));

    expect(res.statusCode).toBe(401);
    expect(await countUsers('new.user@example.com')).toBe(0);
  });

  it('rejects an unverified Google email and creates nothing', async () => {
    const res = await googleLogin(await googleToken({ emailVerified: false }));

    expect(res.statusCode).toBe(401);
    expect(await countUsers('new.user@example.com')).toBe(0);
  });

  it('rejects an email already linked to another Google account', async () => {
    expect((await googleLogin(await googleToken({ sub: 'sub-first' }))).statusCode).toBe(201);

    const res = await googleLogin(await googleToken({ sub: 'sub-second' }));

    expect(res.statusCode).toBe(401);
  });
});
