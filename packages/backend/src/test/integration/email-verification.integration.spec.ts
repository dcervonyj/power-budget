import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import { startContainers, stopContainers, resetState, getPool } from './setup.js';
import { createTestApp } from './app.js';
import { REDIS_CLIENT } from '../../infrastructure/auth/RedisRefreshTokenStore.js';
import type { Redis } from 'ioredis';
import * as jwt from 'jsonwebtoken';
import { TEST_JWT_SECRET } from './app.js';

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

  function verify(token: string, password = PASSWORD): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'POST', url: '/auth/verify-email', payload: { token, password } });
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

  describe('pre-hijack through the verification link (F1)', () => {
    it('the owner who never registered cannot verify the attacker account: no password, no verification', async () => {
      const attackerPassword = 'Att4ckerPass!';
      const userId = await registerUnverified(VICTIM, attackerPassword);
      const [token = ''] = await mailedTokens(userId);

      // The victim opens the mailed link; they do not know the attacker's password.
      const guess = await verify(token, 'victims-own-password');

      expect(guess.statusCode).toBe(401);
      expect(guess.json()).toMatchObject({ code: 'invalid_credentials' });
      expect((await userRow(userId)).email_verified_at).toBeNull();
      expect((await login(VICTIM, attackerPassword)).statusCode).toBe(403);
      // The wrong password did not spend the link: the registrant can still use it.
      const own = await verify(token, attackerPassword);
      expect(own.statusCode).toBe(204);
    });

    it('the victim then claims the unverified account by magic link and the attacker is locked out', async () => {
      const attackerPassword = 'Att4ckerPass!';
      const userId = await registerUnverified(VICTIM, attackerPassword);
      const [token = ''] = await mailedTokens(userId);
      expect((await verify(token, 'victims-own-password')).statusCode).toBe(401);

      const owner = await consumeMagicLink(await insertMagicLink(userId));

      expect(owner.statusCode).toBe(201);
      expect((await userRow(userId)).password_hash).toBeNull();
      expect((await login(VICTIM, attackerPassword)).statusCode).toBe(401);
      // The claim also spent the open verification link.
      expect((await verify(token, attackerPassword)).statusCode).toBe(410);
    });
  });

  describe('sessions of an unverified account (F2)', () => {
    function redis(): Redis {
      return app.get<Redis>(REDIS_CLIENT, { strict: false });
    }

    async function planSession(userId: string): Promise<string> {
      const refresh = randomBytes(32).toString('hex');
      const hash = createHash('sha256').update(refresh).digest('hex');
      // The legacy shape: a bare user id, written before sessions were versioned and before the
      // per-user index existed. No index entry, so only the durable session version can kill it.
      await redis().set(`refresh:${hash}`, userId, 'EX', 3600);

      return refresh;
    }

    function refresh(token: string): Promise<LightMyRequestResponse> {
      return app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken: token } });
    }

    it('no login path hands an unverified account a token', async () => {
      const userId = await registerUnverified('nosession@example.com');

      const password = await login('nosession@example.com');
      const wrong = await login('nosession@example.com', 'Wr0ngPass!!');
      const resent = await resend('nosession@example.com');

      expect(password.statusCode).toBe(403);
      expect(password.body).not.toContain('accessToken');
      expect(password.body).not.toContain('refreshToken');
      expect(wrong.body).not.toContain('accessToken');
      expect(resent.body).not.toContain('accessToken');
      expect(await redis().keys('refresh:*')).toEqual([]);
      expect(userId).toBeTruthy();
    });

    it('claiming by magic link revokes every refresh token the account held', async () => {
      const userId = await registerUnverified('claimed@example.com');
      const stale = await planSession(userId);
      expect((await refresh(stale)).statusCode).toBe(201);
      const stale2 = await planSession(userId);

      const owner = await consumeMagicLink(await insertMagicLink(userId));

      expect(owner.statusCode).toBe(201);
      expect((await refresh(stale2)).statusCode).toBe(401);
      expect((await refresh(owner.json<AuthResponse>().refreshToken)).statusCode).toBe(201);
    });

    function me(accessToken: string): Promise<LightMyRequestResponse> {
      return app.inject({
        method: 'GET',
        url: '/users/me',
        headers: { authorization: `Bearer ${accessToken}` },
      });
    }

    /** What an access token minted before the claim looks like: sign-in-time version 0. */
    function preClaimAccessToken(userId: string): string {
      return jwt.sign({ sub: userId, householdId: null, sv: 0 }, TEST_JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: '15m',
      });
    }

    it('F2: claiming by magic link kills the access token the account held', async () => {
      const userId = await registerUnverified('access@example.com');
      const stale = preClaimAccessToken(userId);
      expect((await me(stale)).statusCode).toBe(200);

      const owner = await consumeMagicLink(await insertMagicLink(userId));

      expect(owner.statusCode).toBe(201);
      expect((await me(stale)).statusCode).toBe(401);
      expect((await me(owner.json<AuthResponse>().accessToken)).statusCode).toBe(200);
    });

    it('F7: a refresh token that predates the index (bare user id) dies with the claim', async () => {
      const userId = await registerUnverified('legacy@example.com');
      const legacy = await planSession(userId);

      await consumeMagicLink(await insertMagicLink(userId));

      expect((await refresh(legacy)).statusCode).toBe(401);
    });

    it('F7: a token rotated before the claim is still dead after it', async () => {
      const userId = await registerUnverified('rotated@example.com');
      const first = await planSession(userId);
      const rotated = await refresh(first);
      expect(rotated.statusCode).toBe(201);

      await consumeMagicLink(await insertMagicLink(userId));

      expect((await refresh(rotated.json<AuthResponse>().refreshToken)).statusCode).toBe(401);
    });

    it('F7: a rotation racing the claim cannot outlive it', async () => {
      const userId = await registerUnverified('race@example.com');
      const first = await planSession(userId);
      const link = await insertMagicLink(userId);

      const [rotated] = await Promise.all([refresh(first), consumeMagicLink(link)]);

      // Whichever order won, no token from before the claim works afterwards.
      if (rotated.statusCode === 201) {
        expect((await refresh(rotated.json<AuthResponse>().refreshToken)).statusCode).toBe(401);
      }
      expect((await refresh(first)).statusCode).toBe(401);
    });

    it('F8: the claim revokes durably, with Redis revocation unavailable', async () => {
      const userId = await registerUnverified('redisdown@example.com');
      const stale = await planSession(userId);
      const staleAccess = preClaimAccessToken(userId);
      const link = await insertMagicLink(userId);
      const del = vi.spyOn(redis(), 'del').mockRejectedValue(new Error('redis down'));
      const smembers = vi.spyOn(redis(), 'smembers').mockRejectedValue(new Error('redis down'));

      const owner = await consumeMagicLink(link);
      del.mockRestore();
      smembers.mockRestore();

      expect(owner.statusCode).toBe(201);
      const row = await getPool().query('SELECT session_version FROM users WHERE id = $1', [
        userId,
      ]);
      expect(row.rows[0].session_version).toBe(1);
      expect((await refresh(stale)).statusCode).toBe(401);
      expect((await me(staleAccess)).statusCode).toBe(401);
    });
  });

  describe('lock order of resend and verify (F10)', () => {
    async function waitForBlockedBackend(): Promise<void> {
      await vi.waitFor(
        async () => {
          const waiting = await getPool().query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()",
          );
          expect(waiting.rowCount).toBeGreaterThan(0);
        },
        { timeout: 10_000, interval: 50 },
      );
    }

    async function seed(email: string): Promise<{ userId: string; token: string }> {
      const userId = await registerUnverified(email);
      const [token = ''] = await mailedTokens(userId);

      return { userId, token };
    }

    it('verify waits for a resend holding the user row and both complete, no deadlock', async () => {
      const { userId, token } = await seed('order@example.com');
      const resendTx = await getPool().connect();
      try {
        // A resend mid-flight: user row locked, token rows not yet replaced.
        await resendTx.query('BEGIN');
        await resendTx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);

        const verifying = verify(token);
        await waitForBlockedBackend();
        await resendTx.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [userId]);
        await resendTx.query('COMMIT');

        // The resend replaced the token while verify waited: the old link is spent, not a 500.
        expect((await verifying).statusCode).toBe(410);
      } finally {
        resendTx.release();
      }
    });

    it('positive control: the old order (token row, then user row) deadlocks with the same resend', async () => {
      const { userId, token } = await seed('control@example.com');
      const resendTx = await getPool().connect();
      const verifyTx = await getPool().connect();
      try {
        await resendTx.query('BEGIN');
        await resendTx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
        await verifyTx.query('BEGIN');
        await verifyTx.query('DELETE FROM email_verification_tokens WHERE token_hash = $1', [
          createHash('sha256').update(token).digest('hex'),
        ]);

        const verifyStep = verifyTx.query('UPDATE users SET updated_at = now() WHERE id = $1', [
          userId,
        ]);
        await waitForBlockedBackend();
        const resendStep = resendTx.query(
          'DELETE FROM email_verification_tokens WHERE user_id = $1',
          [userId],
        );
        const settled = await Promise.allSettled([verifyStep, resendStep]);

        const codes = settled.map((r) => (r.status === 'rejected' ? r.reason.code : 'ok'));
        expect(codes).toContain('40P01');
      } finally {
        await resendTx.query('ROLLBACK').catch(() => undefined);
        await verifyTx.query('ROLLBACK').catch(() => undefined);
        resendTx.release();
        verifyTx.release();
      }
    });

    it('a burst of resends and verifies all finish without a 5xx', async () => {
      const { token } = await seed('burst2@example.com');

      const results = await Promise.all([
        verify(token),
        resend('burst2@example.com'),
        resend('burst2@example.com'),
        verify(token),
      ]);

      expect(results.map((r) => r.statusCode).filter((status) => status >= 500)).toEqual([]);
    });
  });

  describe('concurrent resends (F9)', () => {
    it('leave exactly one live token, the newest, whatever the interleaving', async () => {
      const userId = await registerUnverified('burst@example.com');

      await Promise.all([
        resend('burst@example.com'),
        resend('burst@example.com'),
        resend('burst@example.com'),
      ]);

      const live = await getPool().query(
        'SELECT token_hash FROM email_verification_tokens WHERE user_id = $1',
        [userId],
      );
      expect(live.rows).toHaveLength(1);
      const mailed = await mailedTokens(userId);
      const works: number[] = [];
      for (const token of mailed) {
        works.push((await verify(token)).statusCode);
      }
      expect(works.filter((status) => status === 204)).toHaveLength(1);
      expect(
        createHash('sha256')
          .update(mailed.find((_, i) => works[i] === 204) ?? '')
          .digest('hex'),
      ).toBe(live.rows[0].token_hash);
    });
  });

  describe('household and atomicity (F3-F5)', () => {
    async function householdsOf(userId: string): Promise<number> {
      const result = await getPool().query<{ n: number }>(
        'SELECT count(*)::int AS n FROM household_users WHERE user_id = $1',
        [userId],
      );

      return result.rows[0]?.n ?? 0;
    }

    async function withTrigger(
      table: string,
      when: string,
      run: () => Promise<void>,
    ): Promise<void> {
      await getPool().query(
        `CREATE OR REPLACE FUNCTION f_inject_failure() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'injected failure'; END; $$ LANGUAGE plpgsql`,
      );
      await getPool().query(
        `CREATE TRIGGER t_inject BEFORE ${when} ON ${table}
         FOR EACH ROW EXECUTE FUNCTION f_inject_failure()`,
      );
      try {
        await run();
      } finally {
        await getPool().query(`DROP TRIGGER IF EXISTS t_inject ON ${table}`);
      }
    }

    it('F3: registration creates no household; verification creates exactly one', async () => {
      const userId = await registerUnverified('home@example.com');
      expect(await householdsOf(userId)).toBe(0);
      const [token = ''] = await mailedTokens(userId);

      expect((await verify(token)).statusCode).toBe(204);

      expect(await householdsOf(userId)).toBe(1);
    });

    it('F3: the magic-link claim creates the household', async () => {
      const userId = await registerUnverified('home-magic@example.com');
      expect(await householdsOf(userId)).toBe(0);

      expect((await consumeMagicLink(await insertMagicLink(userId))).statusCode).toBe(201);

      expect(await householdsOf(userId)).toBe(1);
    });

    it('F3: a verified account that claims nothing keeps one household when the link is used afterwards', async () => {
      const userId = await registerUnverified('home-twice@example.com');
      const [token = ''] = await mailedTokens(userId);
      expect((await consumeMagicLink(await insertMagicLink(userId))).statusCode).toBe(201);

      // The claim spent the open link; a second verification attempt creates nothing more.
      expect((await verify(token)).statusCode).toBe(410);
      expect(await householdsOf(userId)).toBe(1);
    });

    it('F4: an outbox failure during registration leaves nothing behind and a retry succeeds', async () => {
      await withTrigger('notifications_outbox', 'INSERT', async () => {
        const failed = await register('retry@example.com');
        expect(failed.statusCode).toBe(500);
      });
      const leftovers = await getPool().query(
        `SELECT (SELECT count(*) FROM users WHERE email = 'retry@example.com')::int AS users,
                (SELECT count(*) FROM email_verification_tokens)::int AS tokens`,
      );
      expect(leftovers.rows[0]).toEqual({ users: 0, tokens: 0 });

      const retry = await register('retry@example.com');

      expect(retry.statusCode).toBe(201);
      expect(await mailedTokens(retry.json<RegisterResponse>().userId)).toHaveLength(1);
    });

    it('F4: an outbox failure on resend keeps the previous link working', async () => {
      const userId = await registerUnverified('resend-fail@example.com');
      const [first = ''] = await mailedTokens(userId);

      await withTrigger('notifications_outbox', 'INSERT', async () => {
        expect((await resend('resend-fail@example.com')).statusCode).toBe(500);
      });

      expect((await verify(first)).statusCode).toBe(204);
    });

    it('F5: a failure after the token is spent leaves the link usable', async () => {
      const userId = await registerUnverified('atomic@example.com');
      const [token = ''] = await mailedTokens(userId);

      await withTrigger('users', 'UPDATE', async () => {
        expect((await verify(token)).statusCode).toBe(500);
      });

      expect((await userRow(userId)).email_verified_at).toBeNull();
      expect((await verify(token)).statusCode).toBe(204);
      expect((await login('atomic@example.com')).statusCode).toBe(201);
    });
  });
});
