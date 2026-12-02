import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createMock } from '@golevelup/ts-vitest';
import { startContainers, stopContainers, resetState, getPool } from './setup.js';
import { createTestApp, TEST_JWT_SECRET } from './app.js';
import type { BankConnector } from '../../domain/bank/ports.js';
import {
  BankConsentEndedError,
  BankConsentFlowError,
  BankProviderAuthError,
  BankProviderDataError,
  BankProviderNotConfiguredError,
  BankPsuContextError,
  BankRateLimitedError,
  BankTransientError,
} from '../../domain/bank/errors.js';
import { InMemoryBankConnector } from '../../infrastructure/bank/InMemoryBankConnector.js';
import { InMemoryBankConnectorRegistry } from '../../infrastructure/bank/InMemoryBankConnectorRegistry.js';

interface AuthResponse {
  userId: string;
  accessToken: string;
}

interface ErrorBody {
  statusCode: number;
  code: string;
}

const PASSWORD = 'Str0ngPass!';
const REDIRECT_URI = 'https://app.power-budget.test/connect/callback';
const BANK = { provider: 'gocardless', bankId: 'PKO_PLPKOPPLPW', redirectUri: REDIRECT_URI };

/**
 * CLN-092: typed bank errors reach the client as their mapped status and stable code, never a 500,
 * and the mock connector exists only where BANK_MOCK_ENABLED (or a dev/test NODE_ENV) allows it.
 * Real AppModule against Postgres + Redis.
 */
describe('bank provider errors and the mock switch (CLN-092, real app)', () => {
  let app: NestFastifyApplication;
  let prodApp: NestFastifyApplication;

  beforeAll(async () => {
    await startContainers();
    app = await createTestApp();
    prodApp = await createTestApp({
      NODE_ENV: 'production',
      BANK_MOCK_ENABLED: undefined,
      JWT_SECRET: `${TEST_JWT_SECRET}-padded-to-pass-the-production-length-rule`,
    });
  });

  beforeEach(async () => {
    await resetState();
  });

  afterAll(async () => {
    await app?.close();
    await prodApp?.close();
    await stopContainers();
  });

  async function authHeader(target: NestFastifyApplication, email: string) {
    const res = await target.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: PASSWORD },
    });
    expect(res.statusCode).toBe(201);
    const { userId, accessToken } = res.json<AuthResponse>();
    // Connecting a bank needs an enrolled second factor; the secret itself is not used here.
    await getPool().query(
      `INSERT INTO totp_secrets (user_id, encrypted_secret, verified_at) VALUES ($1, 'unused', now())`,
      [userId],
    );

    return { authorization: `Bearer ${accessToken}` };
  }

  async function connect(target: NestFastifyApplication, email: string, payload: object) {
    return target.inject({
      method: 'POST',
      url: '/bank-connections',
      headers: await authHeader(target, email),
      payload,
    });
  }

  function failingConnector(error: Error): BankConnector {
    return createMock<BankConnector>({
      provider: 'gocardless',
      initiateConsent: () => Promise.reject(error),
    });
  }

  const MAPPED: ReadonlyArray<readonly [string, Error, number, string]> = [
    ['consent ended', new BankConsentEndedError('expired'), 409, 'bank_consent_ended'],
    ['psu context', new BankPsuContextError('missing'), 422, 'bank_psu_context'],
    [
      'consent flow',
      new BankConsentFlowError('expired_authorization_code'),
      409,
      'bank_consent_flow',
    ],
    ['transient', new BankTransientError('timeout'), 503, 'bank_unavailable'],
    ['provider auth', new BankProviderAuthError(), 502, 'bank_provider_auth'],
    ['provider data', new BankProviderDataError('no currency'), 502, 'bank_provider_data'],
    ['rate limited (already mapped)', new BankRateLimitedError(null), 429, 'bank_rate_limited'],
  ];

  describe('mock enabled (NODE_ENV=test)', () => {
    it('positive control: connect bank returns the mock consent URL', async () => {
      const res = await connect(app, 'mock-on@example.com', BANK);

      expect(res.statusCode).toBe(201);
      expect(res.json<{ consentUrl: string }>().consentUrl).toEqual(expect.any(String));
    });

    it.each(MAPPED)(
      '%s maps to a non-500 status and stable code',
      async (_n, err, status, code) => {
        const registry = app.get(InMemoryBankConnectorRegistry, { strict: false });
        registry.register(failingConnector(err));
        try {
          const res = await connect(app, `err-${code}@example.com`, BANK);

          expect(res.statusCode).toBe(status);
          expect(res.json<ErrorBody>()).toMatchObject({ code });
        } finally {
          registry.register(new InMemoryBankConnector());
        }
      },
    );

    it('an unknown provider is a 400, not a 500 (AC3)', async () => {
      const res = await connect(app, 'unknown-provider@example.com', {
        ...BANK,
        provider: 'nordigen',
      });

      expect(res.statusCode).toBe(400);
    });

    it('enable_banking passes validation and, with no connector registered, is a typed 422 (BNK-005)', async () => {
      const res = await connect(app, 'eb-unconfigured@example.com', {
        ...BANK,
        provider: 'enable_banking',
      });

      expect(res.statusCode).toBe(422);
      expect(res.json<ErrorBody>()).toMatchObject({ code: 'bank_provider_not_configured' });
    });
  });

  describe('production without BANK_MOCK_ENABLED', () => {
    it('does not register the mock connector (AC1)', () => {
      const registry = prodApp.get(InMemoryBankConnectorRegistry, { strict: false });

      expect(registry.listProviders()).not.toContain('gocardless');
      expect(() => registry.resolve('gocardless')).toThrow(BankProviderNotConfiguredError);
    });

    it('an unconfigured provider fails with a typed 4xx, not a fake consent URL (AC3)', async () => {
      const res = await connect(prodApp, 'prod-no-mock@example.com', BANK);

      expect(res.statusCode).toBe(422);
      expect(res.json<ErrorBody>()).toMatchObject({ code: 'bank_provider_not_configured' });
      expect(res.body).not.toContain('consentUrl');
    });
  });
});
