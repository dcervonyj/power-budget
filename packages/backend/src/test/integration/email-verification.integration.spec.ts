import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import { startContainers, stopContainers, resetState, getPool } from './setup.js';
import { createTestApp } from './app.js';

interface AuthResponse {
  accessToken: string;
  refreshToken: string;
}

interface RegisterResponse {
  userId: string;
  status: string;
}

const PASSWORD = 'Str0ngPass!';
const VICTIM = 'victim@example.com';

describe('Email verification (AUTH-002)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    await startContainers();
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetState();
  });

  afterAll(async () => {
    await app?.close();
    await stopContainers();
  });

  function register(email: string, password = PASSWORD): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/auth/register', payload: { email, password } });
  }

  function login(email: string, password = PASSWORD): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
  }

  function verify(token: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/auth/verify-email', payload: { token } });
  }

  function resend(email: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/auth/verify-email/resend', payload: { email } });
  }

  function consumeMagicLink(token: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/auth/magic-link/consume', payload: { token } });
  }

  async function mailedTokens(userId: string): Promise<string[]> {
    const result = await getPool().query<{ payload: { link: string } }>(
      `SELECT payload FROM notifications_outbox
       WHERE recipient_user_id = $1 AND kind = 'email_verification' ORDER BY created_at`,
      [userId],
    );

    return result.rows.map((row) => new URL(row.payload.link).searchParams.get('token') ?? '');
  }

  async function insertMagicLink(userId: string): Promise<string> {
    const token = randomBytes(32).toString('hex');
    await getPool().query(
      'INSERT INTO magic_link_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [createHash('sha256').update(token).digest('hex'), userId, new Date(Date.now() + 900_000)],
    );

    return token;
  }

  async function userRow(userId: string): Promise<{
    password_hash: string | null;
    email_verified_at: Date | null;
    totp: number;
  }> {
    const result = await getPool().query(
      `SELECT password_hash, email_verified_at,
              (SELECT count(*)::int FROM totp_secrets WHERE user_id = users.id) AS totp
       FROM users WHERE id = $1`,
      [userId],
    );

    return result.rows[0];
  }

  async function registerUnverified(email: string, password = PASSWORD): Promise<string> {
    const res = await register(email, password);
    expect(res.statusCode).toBe(201);

    return res.json<RegisterResponse>().userId;
  }

  it('register creates an unverified account, issues no tokens and mails a verification link', async () => {
    const res = await register('new@example.com');

    expect(res.statusCode).toBe(201);
    const body = res.json<RegisterResponse>();
    expect(body.status).toBe('verification_required');
    expect(res.body).not.toContain('accessToken');
    expect((await userRow(body.userId)).email_verified_at).toBeNull();
    expect(await mailedTokens(body.userId)).toHaveLength(1);
  });

  it('refuses password login until verified, then accepts the mailed single-use token', async () => {
    const userId = await registerUnverified('flow@example.com');
    const blocked = await login('flow@example.com');
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'email_not_verified' });
    expect(blocked.body).not.toContain('accessToken');
    const [token = ''] = await mailedTokens(userId);

    const ok = await verify(token);
    expect(ok.statusCode).toBe(204);

    const loggedIn = await login('flow@example.com');
    expect(loggedIn.statusCode).toBe(201);
    expect(loggedIn.json<AuthResponse>().accessToken).toBeTruthy();
    const reused = await verify(token);
    expect(reused.statusCode).toBe(410);
    expect(reused.json()).toMatchObject({ code: 'email_verification_expired' });
  });

  it('rejects an expired token with 410', async () => {
    const userId = await registerUnverified('late@example.com');
    const [token = ''] = await mailedTokens(userId);
    await getPool().query(
      "UPDATE email_verification_tokens SET expires_at = now() - interval '1 minute'",
    );

    const res = await verify(token);

    expect(res.statusCode).toBe(410);
    expect((await userRow(userId)).email_verified_at).toBeNull();
  });

  it('rejects an unknown token with 410', async () => {
    const res = await verify('f'.repeat(64));

    expect(res.statusCode).toBe(410);
  });

  it('resend invalidates the older token, is silent for unknown or verified addresses and is rate limited', async () => {
    const userId = await registerUnverified('again@example.com');
    const [first = ''] = await mailedTokens(userId);

    for (let i = 0; i < 3; i += 1) {
      expect((await resend('again@example.com')).statusCode).toBe(204);
    }
    // The registration mail is not counted: 3 resends per hour, the 4th is dropped silently.
    const capped = await resend('again@example.com');
    expect(capped.statusCode).toBe(204);

    const tokens = await mailedTokens(userId);
    expect(tokens).toHaveLength(4);
    expect((await verify(first)).statusCode).toBe(410);
    expect((await verify(tokens[3] ?? '')).statusCode).toBe(204);
    expect((await resend('nobody@example.com')).statusCode).toBe(204);
    expect((await resend('again@example.com')).statusCode).toBe(204);
    expect(await mailedTokens(userId)).toHaveLength(4);
  });

  it('magic-link login marks the email verified (AC3)', async () => {
    const userId = await registerUnverified('magic@example.com');

    const res = await consumeMagicLink(await insertMagicLink(userId));

    expect(res.statusCode).toBe(201);
    expect((await userRow(userId)).email_verified_at).not.toBeNull();
  });

  it('pre-hijack: owner magic link drops the attacker password and TOTP, attacker cannot log in', async () => {
    const attackerPassword = 'Att4ckerPass!';
    const userId = await registerUnverified(VICTIM, attackerPassword);
    await getPool().query(
      `INSERT INTO totp_secrets (user_id, encrypted_secret, verified_at) VALUES ($1, 'x', now())`,
      [userId],
    );
    expect((await login(VICTIM, attackerPassword)).statusCode).toBe(403);

    const owner = await consumeMagicLink(await insertMagicLink(userId));

    expect(owner.statusCode).toBe(201);
    expect(owner.json<AuthResponse>().accessToken).toBeTruthy();
    const row = await userRow(userId);
    expect(row.password_hash).toBeNull();
    expect(row.totp).toBe(0);
    expect(row.email_verified_at).not.toBeNull();
    const attacker = await login(VICTIM, attackerPassword);
    expect(attacker.statusCode).toBe(401);
    expect(attacker.body).not.toContain('accessToken');
  });
});
