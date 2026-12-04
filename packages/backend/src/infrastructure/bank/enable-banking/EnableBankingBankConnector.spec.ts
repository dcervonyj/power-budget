import { BankConnectionId, EncryptedString, UserId } from '@power-budget/core';
import { describe, expect, it, vi } from 'vitest';
import type { Encryption } from '../../../domain/auth/ports.js';
import { CONNECTION_WIDE_REQUEST } from '../../../domain/bank/ports.js';
import {
  BankConsentEndedError,
  BankConsentFlowError,
  BankProviderAuthError,
  BankProviderDataError,
  BankPsuContextError,
  BankRateLimitedError,
  BankTransientError,
} from '../../../domain/bank/errors.js';
import { EnableBankingBankConnector } from './EnableBankingBankConnector.js';
import { EnableBankingClient } from './EnableBankingClient.js';
import { EnableBankingConsentState } from './EnableBankingConsentState.js';
import {
  fixture,
  fixtureAs,
  jsonResponse,
  testExponentSource,
  testSigner,
} from './test-support.js';

const NOW = new Date('2026-12-02T10:00:00Z');
const CONNECTION = BankConnectionId.of('00000000-0000-7000-8000-000000000001');
const USER = UserId.of('00000000-0000-7000-8000-0000000000aa');
const SECRET = 'server-secret';
const PKO_SESSION = '00000000-0000-4000-8000-0000000000b3';
const WISE_SESSION = '00000000-0000-4000-8000-0000000000b2';
const PKO_UID = '00000000-0000-4000-8000-0000000000e1';
const THB_UID = '00000000-0000-4000-8000-0000000000d1';
const PSU = { ipAddress: '203.0.113.9', userAgent: 'agent/1', acceptLanguage: 'pl' };

/** A recorded JSON body read as a caller-chosen type (JSON.parse is untyped: no assertion). */
function bodyAs<T>(body: unknown): T {
  return JSON.parse(JSON.stringify(body));
}

type Route = Response | Error | (() => Response);

interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

/** Encryption double: reversible, and visibly not the plaintext. */
class FakeEncryption implements Encryption {
  async encrypt(plaintext: string): Promise<EncryptedString> {
    return EncryptedString.of(`enc:${Buffer.from(plaintext).toString('base64')}`);
  }

  async decrypt(ciphertext: EncryptedString): Promise<string> {
    return Buffer.from(ciphertext.slice(4), 'base64').toString('utf8');
  }
}

function setup(
  routes: Readonly<Record<string, Route>>,
  exponents: ReadonlyMap<string, number> | undefined = undefined,
) {
  const calls: Call[] = [];
  const fetchFn = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push({
      method,
      path: url.pathname,
      query: url.searchParams,
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const route = routes[`${method} ${url.pathname}`];
    if (route === undefined) {
      throw new Error(`unexpected call ${method} ${url.pathname}`);
    }
    if (route instanceof Error) {
      throw route;
    }

    return typeof route === 'function' ? route() : route.clone();
  });
  const client = new EnableBankingClient({
    signer: testSigner(() => NOW),
    fetchFn,
    now: () => NOW,
  });
  const encryption = new FakeEncryption();
  const connector = new EnableBankingBankConnector(
    client,
    encryption,
    SECRET,
    testExponentSource(exponents),
    () => NOW,
  );

  return { connector, calls, encryption };
}

function consentFor(
  sessionId: string,
  requiredPsuHeaders: string[] | null = [],
): Promise<EncryptedString> {
  return new FakeEncryption().encrypt(
    JSON.stringify({
      v: 1,
      sessionId,
      aspsp: { name: 'PKO Bank Polski', country: 'PL' },
      requiredPsuHeaders,
    }),
  );
}

const ASPSPS = jsonResponse(fixture('aspsps-allowlist.json'));

describe('EnableBankingBankConnector', () => {
  it('is the enable_banking provider', () => {
    expect(setup({}).connector.provider).toBe('enable_banking');
  });

  describe('D1 catalogue', () => {
    it('lists only PKO BP of the country (Wise is wise_personal, never Enable Banking)', async () => {
      const { connector, calls } = setup({ 'GET /aspsps': ASPSPS });

      const banks = await connector.listSupportedBanks('PL');

      expect(banks).toEqual([
        {
          bankId: 'PL:PKO Bank Polski',
          name: 'PKO Bank Polski',
          countryCode: 'PL',
          logoUrl: 'https://example.test/x.png',
          provider: 'enable_banking',
        },
      ]);
      expect(calls.map((c) => c.query.get('country'))).toEqual(['PL']);
    });

    it('lists nothing when the country has none of them', async () => {
      const { connector } = setup({ 'GET /aspsps': jsonResponse({ aspsps: [] }) });

      await expect(connector.listSupportedBanks('DE')).resolves.toEqual([]);
    });
  });

  describe('D2 initiateConsent', () => {
    const input = {
      connectionId: CONNECTION,
      userId: USER,
      bankId: 'PL:PKO Bank Polski',
      redirectUri: 'https://app.example.test/bank/consent/callback',
      historyDays: 90,
    };
    const routes = {
      'GET /aspsps': ASPSPS,
      'POST /auth': jsonResponse(fixture('auth-response.json')),
    };

    it('posts /auth with valid_until = now + maximum_consent_validity in UTC and a signed state', async () => {
      const { connector, calls } = setup(routes);

      const result = await connector.initiateConsent(input);

      const auth = calls.find((c) => c.path === '/auth');
      expect(auth?.body).toMatchObject({
        access: { valid_until: '2027-05-31T10:00:00Z' },
        aspsp: { name: 'PKO Bank Polski', country: 'PL' },
        redirect_url: input.redirectUri,
        psu_type: 'personal',
      });
      expect(result.consentUrl).toBe('https://auth.example.test/start?token=ANON');
      const state = bodyAs<{ state: string }>(auth?.body).state;
      expect(result.externalConsentRef).toBe(state);
      expect(new EnableBankingConsentState(SECRET).verify(state)).toBe(CONNECTION);
    });

    it('signs a mobile marker into the state of a mobile consent', async () => {
      const { connector, calls } = setup(routes);

      await connector.initiateConsent({ ...input, client: 'mobile' });

      const state = bodyAs<{ state: string }>(calls.find((c) => c.path === '/auth')?.body).state;
      expect(state.split('.')[1]).toMatch(/^m~/);
      expect(new EnableBankingConsentState(SECRET).verify(state)).toBe(CONNECTION);
    });

    it('uses the ASPSP maximum, not a fixed window', async () => {
      const shorter = {
        aspsps: [
          {
            ...fixtureAs<{ aspsps: object[] }>('aspsps-allowlist.json').aspsps[0],
            maximum_consent_validity: 7776000,
          },
        ],
      };
      const { connector, calls } = setup({ ...routes, 'GET /aspsps': jsonResponse(shorter) });

      await connector.initiateConsent(input);

      expect(calls.find((c) => c.path === '/auth')?.body).toMatchObject({
        access: { valid_until: '2027-03-02T10:00:00Z' },
      });
    });

    it('falls back to 90 days when the ASPSP states no maximum', async () => {
      const none = {
        aspsps: [
          {
            ...fixtureAs<{ aspsps: object[] }>('aspsps-allowlist.json').aspsps[0],
            maximum_consent_validity: null,
          },
        ],
      };
      const { connector, calls } = setup({ ...routes, 'GET /aspsps': jsonResponse(none) });

      await connector.initiateConsent(input);

      expect(calls.find((c) => c.path === '/auth')?.body).toMatchObject({
        access: { valid_until: '2027-03-02T10:00:00Z' },
      });
    });

    it.each(['PL:Example Bank Headers', 'PL:Wise', 'BE:Wise', 'PL:Unknown', 'Wise', ''])(
      'refuses the bank %j that is not on the allow-list',
      async (bankId) => {
        const { connector, calls } = setup(routes);

        await expect(connector.initiateConsent({ ...input, bankId })).rejects.toBeInstanceOf(
          BankProviderDataError,
        );
        expect(calls.some((c) => c.path === '/auth')).toBe(false);
      },
    );

    it('binds each consent to its own connection with its own nonce', async () => {
      const { connector } = setup(routes);
      const other = BankConnectionId.of('00000000-0000-7000-8000-000000000002');

      const a = await connector.initiateConsent(input);
      const b = await connector.initiateConsent({ ...input, connectionId: other });

      const state = new EnableBankingConsentState(SECRET);
      expect(state.verify(a.externalConsentRef)).toBe(CONNECTION);
      expect(state.verify(b.externalConsentRef)).toBe(other);
    });
  });

  describe('D3 completeConsent', () => {
    const state = new EnableBankingConsentState(SECRET).issue(CONNECTION);
    const sessionRoutes = (session: string) => ({
      'POST /sessions': jsonResponse(fixture(session)),
      'GET /aspsps': ASPSPS,
    });

    it('creates the session and returns the encrypted session id and the consent end', async () => {
      const { connector, calls } = setup(sessionRoutes('session-pko.json'));

      const result = await connector.completeConsent({
        externalConsentRef: state,
        callbackPayload: { code: 'auth-code', state },
      });

      expect(calls.find((c) => c.path === '/sessions')?.body).toEqual({ code: 'auth-code' });
      expect(result.expiresAt).toEqual(new Date('2027-04-28T10:00:00Z'));
      expect(result.consentToken).not.toContain(PKO_SESSION);
      expect(await new FakeEncryption().decrypt(result.consentToken)).toBe(
        JSON.stringify({
          v: 1,
          sessionId: PKO_SESSION,
          aspsp: { name: 'PKO Bank Polski', country: 'PL' },
          requiredPsuHeaders: [],
        }),
      );
    });

    it('rejects a session of another bank than the one the consent was started for', async () => {
      const { connector, calls } = setup({
        ...sessionRoutes('session-pko.json'),
        [`DELETE /sessions/${PKO_SESSION}`]: new Response(null, { status: 204 }),
      });

      await expect(
        connector.completeConsent({
          externalConsentRef: state,
          callbackPayload: { code: 'auth-code', state },
          bankId: 'PL:mBank',
        }),
      ).rejects.toMatchObject({ problem: 'bank_mismatch' });
      expect(
        calls.some((c) => c.method === 'DELETE' && c.path === `/sessions/${PKO_SESSION}`),
      ).toBe(true);
    });

    it('accepts a session of the bank the consent was started for', async () => {
      const { connector } = setup(sessionRoutes('session-pko.json'));

      const result = await connector.completeConsent({
        externalConsentRef: state,
        callbackPayload: { code: 'auth-code', state },
        bankId: 'PL:PKO Bank Polski',
      });

      expect(result.expiresAt).toEqual(new Date('2027-04-28T10:00:00Z'));
    });

    it('keeps the session when the catalogue lookup fails after the code is used', async () => {
      const { connector, calls } = setup({
        ...sessionRoutes('session-pko.json'),
        'GET /aspsps': jsonResponse({}, 500),
      });

      const result = await connector.completeConsent({
        externalConsentRef: state,
        callbackPayload: { code: 'auth-code', state },
      });

      expect(calls.filter((c) => c.path === '/sessions')).toHaveLength(1);
      expect(JSON.parse(await new FakeEncryption().decrypt(result.consentToken))).toMatchObject({
        sessionId: PKO_SESSION,
        requiredPsuHeaders: null,
      });
    });

    it('resolves the required headers on the first attended fetch after a failed lookup', async () => {
      const session = {
        ...fixtureAs<object>('session-pko.json'),
        aspsp: { name: 'Example Bank Headers', country: 'PL' },
      };
      const down = setup({
        'POST /sessions': jsonResponse(session),
        'GET /aspsps': jsonResponse({}, 500),
      });
      const { consentToken } = await down.connector.completeConsent({
        externalConsentRef: state,
        callbackPayload: { code: 'auth-code', state },
      });

      const later = setup({
        [`GET /accounts/${PKO_UID}/balances`]: jsonResponse(fixture('balances.json')),
        'GET /aspsps': ASPSPS,
      });
      await later.connector.fetchBalances({
        account: { externalId: PKO_UID },
        consent: consentToken,
        psu: PSU,
      });

      const balanceCall = later.calls.find((c) => c.path.endsWith('/balances'));
      expect(balanceCall?.headers['psu-ip-address']).toBe('203.0.113.9');
      expect(balanceCall?.headers['psu-user-agent']).toBe('agent/1');
    });

    it('keeps the ASPSP required_psu_headers with the consent', async () => {
      const session = {
        ...fixtureAs<object>('session-pko.json'),
        aspsp: { name: 'Example Bank Headers', country: 'PL' },
      };
      const { connector } = setup({
        ...sessionRoutes('session-pko.json'),
        'POST /sessions': jsonResponse(session),
      });

      const result = await connector.completeConsent({
        externalConsentRef: state,
        callbackPayload: { code: 'auth-code', state },
      });

      expect(JSON.parse(await new FakeEncryption().decrypt(result.consentToken))).toMatchObject({
        requiredPsuHeaders: ['Psu-Ip-Address', 'Psu-User-Agent'],
      });
    });

    it.each([
      ['no code', { state }],
      ['no state', { code: 'c' }],
      ['an empty code', { code: '', state }],
      ['a forged state', { code: 'c', state: `${state}x` }],
      [
        'a state of another consent',
        { code: 'c', state: new EnableBankingConsentState(SECRET).issue(CONNECTION) },
      ],
      [
        'a state signed with another secret',
        { code: 'c', state: new EnableBankingConsentState('x').issue(CONNECTION) },
      ],
    ])('refuses a callback with %s, before the code is used', async (_name, callbackPayload) => {
      const { connector, calls } = setup(sessionRoutes('session-pko.json'));

      await expect(
        connector.completeConsent({ externalConsentRef: state, callbackPayload }),
      ).rejects.toEqual(new BankConsentFlowError('invalid_callback'));
      expect(calls).toEqual([]);
    });

    it('refuses a malformed valid_until', async () => {
      const bad = {
        ...fixtureAs<{ access: object }>('session-pko.json'),
        access: { valid_until: 'soon' },
      };
      const { connector } = setup({
        ...sessionRoutes('session-pko.json'),
        'POST /sessions': jsonResponse(bad),
      });

      await expect(
        connector.completeConsent({
          externalConsentRef: state,
          callbackPayload: { code: 'c', state },
        }),
      ).rejects.toBeInstanceOf(BankProviderDataError);
    });
  });

  describe('AC1 contract: PKO BP (SPK-001 fixtures)', () => {
    it('lists the account keyed by identification_hash with the booked balance', async () => {
      const { connector, calls } = setup({
        'GET /sessions/00000000-0000-4000-8000-0000000000b3': jsonResponse(
          fixture('session-pko.json'),
        ),
        [`GET /accounts/${PKO_UID}/balances`]: jsonResponse(fixture('balances.json')),
      });

      const accounts = await connector.listAccounts(CONNECTION, await consentFor(PKO_SESSION));

      expect(accounts).toEqual([
        {
          externalId: PKO_UID,
          name: 'Anon PKO',
          iban: 'PL00000000000000000000000001',
          currency: 'PLN',
          balanceMinor: 9050n,
          identificationHash: 'hash-pko-pln',
        },
      ]);
      expect(calls.every((c) => c.headers['psu-ip-address'] === undefined)).toBe(true);
    });

    it('drops a scheduled row before mapping, so its unrepresentable amount cannot fail the fetch', async () => {
      const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
      const row = (status: string) => ({
        ...first,
        status,
        transaction_amount: { currency: 'PLN', amount: '1.234' },
      });
      const input = async () => ({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        dateFrom: new Date('2026-01-01T00:00:00Z'),
        strategy: 'longest' as const,
        psu: null,
      });
      const route = (status: string) => ({
        [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse({ transactions: [row(status)] }),
      });

      await expect(
        setup(route('SCHD')).connector.fetchTransactions(await input()),
      ).resolves.toEqual([]);
      await expect(
        setup(route('BOOK')).connector.fetchTransactions(await input()),
      ).rejects.toBeInstanceOf(BankProviderDataError);
    });

    it('skips a malformed row, reports it without its content and maps the rest (BNK-006)', async () => {
      const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
      const good = { ...first, status: 'BOOK' };
      const bad = {
        ...first,
        status: 'BOOK',
        transaction_amount: { currency: 'PLN', amount: '1.234' },
      };
      const rejected: { index: number; reason: string; fingerprint: string }[] = [];
      const { connector } = setup({
        [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse({
          transactions: [good, bad, good],
        }),
      });

      const rows = await connector.fetchTransactions({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        dateFrom: new Date('2026-01-01T00:00:00Z'),
        strategy: 'longest',
        psu: null,
        onRejectedRow: (r) => rejected.push(r),
      });

      expect(rows).toHaveLength(2);
      expect(rejected).toEqual([
        {
          index: 1,
          reason: 'amount has more than 2 decimals for PLN',
          fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      ]);
    });

    it('F9: asks the gate before each balance call and skips the balance when it says no', async () => {
      const { connector, calls } = setup({
        'GET /sessions/00000000-0000-4000-8000-0000000000b3': jsonResponse(
          fixture('session-pko.json'),
        ),
        [`GET /accounts/${PKO_UID}/balances`]: jsonResponse(fixture('balances.json')),
      });
      const asked: string[] = [];

      const accounts = await connector.listAccounts(
        CONNECTION,
        await consentFor(PKO_SESSION),
        null,
        async (externalId) => {
          asked.push(externalId);

          return externalId === CONNECTION_WIDE_REQUEST;
        },
      );

      expect(asked).toEqual([CONNECTION_WIDE_REQUEST, PKO_UID]);
      expect(accounts.map((a) => a.balanceMinor)).toEqual([null]);
      expect(calls.some((c) => c.path.endsWith('/balances'))).toBe(false);
    });

    it('F13: makes no request at all when the gate refuses the session lookup', async () => {
      const { connector, calls } = setup({});

      const accounts = await connector.listAccounts(
        CONNECTION,
        await consentFor(PKO_SESSION),
        null,
        async () => false,
      );

      expect(accounts).toEqual([]);
      expect(calls).toHaveLength(0);
    });

    it('F8: asks the gate before every transactions page and stops when it says no', async () => {
      const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
      let served = 0;
      const { connector } = setup({
        [`GET /accounts/${PKO_UID}/transactions`]: () => {
          served += 1;

          return jsonResponse({
            transactions: [{ ...first, status: 'BOOK' }],
            continuation_key: `k${served}`,
          });
        },
      });
      let granted = 0;

      const rows = await connector.fetchTransactions({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        dateFrom: new Date('2026-01-01T00:00:00Z'),
        strategy: 'longest',
        psu: null,
        gate: async () => {
          granted += 1;

          return granted <= 2;
        },
      });

      expect(served).toBe(2);
      expect(granted).toBe(3);
      expect(rows).toHaveLength(2);
    });

    it('F10: skips a quarantined row before mapping and does not report it again', async () => {
      const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
      const bad = {
        ...first,
        status: 'BOOK',
        transaction_amount: { currency: 'PLN', amount: '1.234' },
      };
      const route = {
        [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse({ transactions: [bad] }),
      };
      const reported: { fingerprint: string }[] = [];
      const input = async (quarantined?: ReadonlySet<string>) => ({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        dateFrom: new Date('2026-01-01T00:00:00Z'),
        strategy: 'longest' as const,
        psu: null,
        onRejectedRow: (r: { fingerprint: string }) => reported.push(r),
        ...(quarantined === undefined ? {} : { quarantined }),
      });
      await setup(route).connector.fetchTransactions(await input());
      const [fingerprint] = reported.map((r) => r.fingerprint);
      reported.length = 0;

      await setup(route).connector.fetchTransactions(await input(new Set([fingerprint ?? ''])));

      expect(reported).toEqual([]);
    });

    it('gives the same bad row the same fingerprint on every fetch (F4)', async () => {
      const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
      const bad = {
        ...first,
        status: 'BOOK',
        transaction_amount: { currency: 'PLN', amount: '1.234' },
      };
      const fingerprints: string[] = [];
      for (let run = 0; run < 2; run += 1) {
        const { connector } = setup({
          [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse({ transactions: [bad] }),
        });
        await connector.fetchTransactions({
          account: { externalId: PKO_UID },
          consent: await consentFor(PKO_SESSION),
          dateFrom: new Date('2026-01-01T00:00:00Z'),
          strategy: 'longest',
          psu: null,
          onRejectedRow: (r) => fingerprints.push(r.fingerprint),
        });
      }

      expect(fingerprints[0]).toBe(fingerprints[1]);
    });

    it('maps every status, sign and the FX original amount, dropping scheduled rows', async () => {
      const { connector, calls } = setup({
        [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse(fixture('transactions-pko.json')),
      });

      const rows = await connector.fetchTransactions({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        dateFrom: new Date('2026-01-01T23:30:00Z'),
        strategy: 'longest',
        psu: null,
      });

      expect(rows.map((r) => [r.entryReference, r.status, r.amountMinor, r.direction])).toEqual([
        ['R1', 'booked', -950n, 'debit'],
        ['R2', 'booked', 100000n, 'credit'],
        ['R3', 'booked', -3640n, 'debit'],
        [null, 'cancelled', -500n, 'debit'],
        [null, 'other', 1n, 'credit'],
      ]);
      expect(rows.find((r) => r.entryReference === 'R3')?.originalAmount).toEqual({
        amountMinor: -31668n,
        currency: 'THB',
      });
      expect(rows.some((r) => r.status === 'scheduled')).toBe(false);
      expect(calls[0]?.query.get('date_from')).toBe('2026-01-01');
      expect(calls[0]?.query.get('strategy')).toBe('longest');
    });
  });

  describe('AC1 contract: Wise (SPK-001 fixtures)', () => {
    it('lists one account per currency, each with its own hash and currency exponent', async () => {
      const { connector } = setup({
        [`GET /sessions/${WISE_SESSION}`]: jsonResponse(fixture('session-wise.json')),
        [`GET /accounts/${THB_UID}/balances`]: jsonResponse({
          balances: [
            {
              ...fixtureAs<{ balances: object[] }>('balances.json').balances[0],
              balance_amount: { currency: 'THB', amount: '1234.50' },
            },
          ],
        }),
        'GET /accounts/00000000-0000-4000-8000-0000000000d2/balances': jsonResponse(
          fixture('balances.json'),
        ),
      });

      const accounts = await connector.listAccounts(CONNECTION, await consentFor(WISE_SESSION));

      expect(accounts.map((a) => [a.currency, a.identificationHash, a.balanceMinor])).toEqual([
        ['THB', 'hash-wise-thb', 123450n],
        ['PLN', 'hash-wise-pln', 9050n],
      ]);
    });

    it('maps pending, hold and rejected rows and reads x.500 amounts', async () => {
      const { connector } = setup({
        [`GET /accounts/${THB_UID}/transactions`]: jsonResponse(
          fixture('transactions-wise-statuses.json'),
        ),
      });

      const rows = await connector.fetchTransactions({
        account: { externalId: THB_UID },
        consent: await consentFor(WISE_SESSION),
        dateFrom: NOW,
        strategy: 'default',
        psu: null,
      });

      expect(rows.map((r) => [r.status, r.amountMinor, r.entryReference])).toEqual([
        ['pending', -1234n, null],
        ['pending', -100n, null],
        ['cancelled', 200n, null],
      ]);
    });
  });

  describe('fetchBalances, PSU headers and consent status', () => {
    it('maps the balances of an account as reported', async () => {
      const { connector } = setup({
        [`GET /accounts/${PKO_UID}/balances`]: jsonResponse(fixture('balances.json')),
      });

      const balances = await connector.fetchBalances({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        psu: null,
      });

      expect(balances.map((b) => [b.balanceType, b.amount.amountMinor, b.referenceDate])).toEqual([
        ['ITAV', 10000n, null],
        ['ITBD', 9050n, '2026-01-02'],
      ]);
    });

    it('reads the exponents from the source on every fetch path', async () => {
      const stored = new Map([['PLN', 3]]);
      const consent = await consentFor(PKO_SESSION);
      const balancesRoute = {
        [`GET /accounts/${PKO_UID}/balances`]: jsonResponse(fixture('balances.json')),
      };

      const accounts = await setup(
        {
          [`GET /sessions/${PKO_SESSION}`]: jsonResponse(fixture('session-pko.json')),
          ...balancesRoute,
        },
        stored,
      ).connector.listAccounts(CONNECTION, consent);
      const balances = await setup(balancesRoute, stored).connector.fetchBalances({
        account: { externalId: PKO_UID },
        consent,
        psu: null,
      });
      const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
      const rows = await setup(
        {
          [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse({
            transactions: [
              {
                ...first,
                status: 'BOOK',
                transaction_amount: { currency: 'PLN', amount: '1.500' },
              },
            ],
          }),
        },
        stored,
      ).connector.fetchTransactions({
        account: { externalId: PKO_UID },
        consent,
        dateFrom: new Date('2026-01-01T00:00:00Z'),
        strategy: 'longest',
        psu: null,
      });

      expect(accounts[0]?.balanceMinor).toBe(90500n);
      expect(balances.map((b) => b.amount.amountMinor)).toEqual([100000n, 90500n]);
      expect(rows.map((r) => r.amountMinor)).toEqual([-1500n]);
    });

    it('sends the PSU headers the ASPSP requires on an attended fetch, none on an unattended one', async () => {
      const route = {
        [`GET /accounts/${PKO_UID}/balances`]: jsonResponse(fixture('balances.json')),
      };
      const consent = await consentFor(PKO_SESSION, ['Psu-Ip-Address', 'Psu-User-Agent']);

      const attended = setup(route);
      await attended.connector.fetchBalances({
        account: { externalId: PKO_UID },
        consent,
        psu: PSU,
      });
      const unattended = setup(route);
      await unattended.connector.fetchBalances({
        account: { externalId: PKO_UID },
        consent,
        psu: null,
      });

      expect(attended.calls[0]?.headers).toMatchObject({
        'psu-ip-address': '203.0.113.9',
        'psu-user-agent': 'agent/1',
      });
      expect(attended.calls[0]?.headers['psu-accept-language']).toBeUndefined();
      expect(unattended.calls[0]?.headers['psu-ip-address']).toBeUndefined();
    });

    it.each(['EXPIRED', 'REVOKED'])(
      'listAccounts throws BankConsentEndedError on a %s session answered with 200 (F5)',
      async (status) => {
        const session = { ...fixtureAs<object>('session-pko.json'), status };
        const { connector } = setup({ [`GET /sessions/${PKO_SESSION}`]: jsonResponse(session) });

        await expect(
          connector.listAccounts(CONNECTION, await consentFor(PKO_SESSION)),
        ).rejects.toBeInstanceOf(BankConsentEndedError);
      },
    );

    it.each([
      ['AUTHORIZED', 'active'],
      ['EXPIRED', 'expired'],
      ['REVOKED', 'revoked'],
    ])('reports a %s session as %s with its valid_until', async (status, expected) => {
      const session = { ...fixtureAs<object>('session-pko.json'), status };
      const { connector } = setup({ [`GET /sessions/${PKO_SESSION}`]: jsonResponse(session) });

      await expect(connector.getConsentStatus(await consentFor(PKO_SESSION))).resolves.toEqual({
        status: expected,
        validUntil: new Date('2027-04-28T10:00:00Z'),
      });
    });

    it('reports the recorded session response, which carries no status, from its valid_until', async () => {
      const { connector } = setup({
        [`GET /sessions/${PKO_SESSION}`]: jsonResponse(fixture('session.json')),
      });

      await expect(connector.getConsentStatus(await consentFor(PKO_SESSION))).resolves.toEqual({
        status: 'active',
        validUntil: new Date('2027-04-28T10:00:00Z'),
      });
    });

    it('refuses an unknown session status', async () => {
      const session = { ...fixtureAs<object>('session-pko.json'), status: 'NEW' };
      const { connector } = setup({ [`GET /sessions/${PKO_SESSION}`]: jsonResponse(session) });

      await expect(
        connector.getConsentStatus(await consentFor(PKO_SESSION)),
      ).rejects.toBeInstanceOf(BankProviderDataError);
    });

    it('refuses a stored consent that is not ours', async () => {
      const { connector } = setup({});
      const bad = await new FakeEncryption().encrypt(JSON.stringify({ sessionId: 5 }));

      await expect(connector.getConsentStatus(bad)).rejects.toBeInstanceOf(BankProviderDataError);
    });
  });

  describe('D6 disconnect', () => {
    it('deletes the session', async () => {
      const { connector, calls } = setup({
        [`DELETE /sessions/${PKO_SESSION}`]: new Response(null, { status: 204 }),
      });

      await connector.disconnect(CONNECTION, await consentFor(PKO_SESSION));

      expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
        `DELETE /sessions/${PKO_SESSION}`,
      ]);
    });

    it('counts an already ended session as disconnected, and surfaces other failures', async () => {
      const ended = setup({
        [`DELETE /sessions/${PKO_SESSION}`]: jsonResponse(
          fixture('error-closed-session.json'),
          403,
        ),
      });
      const down = setup({ [`DELETE /sessions/${PKO_SESSION}`]: jsonResponse({}, 503) });
      const consent = await consentFor(PKO_SESSION);

      await expect(ended.connector.disconnect(CONNECTION, consent)).resolves.toBeUndefined();
      await expect(down.connector.disconnect(CONNECTION, consent)).rejects.toBeInstanceOf(
        BankTransientError,
      );
    });
  });

  it('refreshConsent is not supported: consent starts again with initiateConsent', async () => {
    await expect(setup({}).connector.refreshConsent()).rejects.toThrow('initiateConsent');
  });

  describe('every plan-banking §1.9 error surfaces as its domain error', () => {
    const FAILURES: readonly (readonly [string, Response | Error, () => unknown])[] = [
      [
        'ASPSP_RATE_LIMIT_EXCEEDED',
        jsonResponse(fixture('error-aspsp-rate-limit-exceeded.json'), 429),
        () => new BankRateLimitedError(null),
      ],
      ['429 without a code', jsonResponse({}, 429), () => new BankRateLimitedError(null)],
      [
        'EXPIRED_SESSION',
        jsonResponse(fixture('error-expired-session.json'), 401),
        () => new BankConsentEndedError('expired'),
      ],
      [
        'REVOKED_SESSION',
        jsonResponse(fixture('error-revoked-session.json'), 401),
        () => new BankConsentEndedError('revoked'),
      ],
      [
        'CLOSED_SESSION',
        jsonResponse(fixture('error-closed-session.json'), 401),
        () => new BankConsentEndedError('closed'),
      ],
      [
        'PSU_HEADER_NOT_PROVIDED',
        jsonResponse(fixture('error-psu-header-not-provided.json'), 400),
        () => new BankPsuContextError('missing'),
      ],
      [
        'PSU_HEADER_INVALID',
        jsonResponse(fixture('error-psu-header-invalid.json'), 400),
        () => new BankPsuContextError('invalid'),
      ],
      [
        'EXPIRED_AUTHORIZATION_CODE',
        jsonResponse(fixture('error-expired-authorization-code.json'), 422),
        () => new BankConsentFlowError('expired_authorization_code'),
      ],
      [
        'WRONG_SESSION_STATUS',
        jsonResponse(fixture('error-wrong-session-status.json'), 422),
        () => new BankConsentFlowError('wrong_session_status'),
      ],
      ['5xx', jsonResponse({}, 502), () => new BankTransientError('HTTP 502')],
      [
        'network failure',
        new TypeError('fetch failed'),
        () => new BankTransientError('network TypeError'),
      ],
      ['401 from EB', jsonResponse({}, 401), () => new BankProviderAuthError()],
      ['an unknown 4xx', jsonResponse({}, 418), () => new BankProviderDataError('HTTP 418')],
    ];

    it.each(FAILURES)('fetchTransactions: %s', async (_name, response, expected) => {
      const { connector } = setup({ [`GET /accounts/${PKO_UID}/transactions`]: response });

      await expect(
        connector.fetchTransactions({
          account: { externalId: PKO_UID },
          consent: await consentFor(PKO_SESSION),
          dateFrom: NOW,
          strategy: 'default',
          psu: null,
        }),
      ).rejects.toEqual(expected());
    });

    it.each(FAILURES)('fetchBalances: %s', async (_name, response, expected) => {
      const { connector } = setup({ [`GET /accounts/${PKO_UID}/balances`]: response });

      await expect(
        connector.fetchBalances({
          account: { externalId: PKO_UID },
          consent: await consentFor(PKO_SESSION),
          psu: null,
        }),
      ).rejects.toEqual(expected());
    });

    it.each(FAILURES)('completeConsent: %s', async (_name, response, expected) => {
      const state = new EnableBankingConsentState(SECRET).issue(CONNECTION);
      const { connector } = setup({ 'POST /sessions': response });

      await expect(
        connector.completeConsent({
          externalConsentRef: state,
          callbackPayload: { code: 'c', state },
        }),
      ).rejects.toEqual(expected());
    });

    it.each(FAILURES)('getConsentStatus: %s', async (_name, response, expected) => {
      const { connector } = setup({ [`GET /sessions/${PKO_SESSION}`]: response });

      await expect(connector.getConsentStatus(await consentFor(PKO_SESSION))).rejects.toEqual(
        expected(),
      );
    });
  });

  describe('money stays exact through the whole path', () => {
    it('refuses a transaction amount with a digit the currency cannot hold', async () => {
      const bad = {
        transactions: [
          {
            ...fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions[0],
            transaction_amount: { currency: 'PLN', amount: '9.505' },
          },
        ],
      };
      const { connector } = setup({ [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse(bad) });

      await expect(
        connector.fetchTransactions({
          account: { externalId: PKO_UID },
          consent: await consentFor(PKO_SESSION),
          dateFrom: NOW,
          strategy: 'default',
          psu: null,
        }),
      ).rejects.toBeInstanceOf(BankProviderDataError);
    });

    it('keeps an amount beyond 2^53 exactly', async () => {
      const big = {
        transactions: [
          {
            ...fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions[0],
            transaction_amount: { currency: 'PLN', amount: '90071992547409.93' },
          },
        ],
      };
      const { connector } = setup({ [`GET /accounts/${PKO_UID}/transactions`]: jsonResponse(big) });

      const [row] = await connector.fetchTransactions({
        account: { externalId: PKO_UID },
        consent: await consentFor(PKO_SESSION),
        dateFrom: NOW,
        strategy: 'default',
        psu: null,
      });

      expect(row?.amountMinor).toBe(-9007199254740993n);
    });
  });
});
