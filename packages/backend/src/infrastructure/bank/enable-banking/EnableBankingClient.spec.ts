import { describe, expect, it, vi } from 'vitest';
import {
  BankConsentEndedError,
  BankConsentFlowError,
  BankProviderAuthError,
  BankProviderDataError,
  BankPsuContextError,
  BankRateLimitedError,
  BankTransientError,
} from '../../../domain/bank/errors.js';
import { EnableBankingClient } from './EnableBankingClient.js';
import { fixture, jsonResponse, testSigner } from './test-support.js';

const UID = '00000000-0000-4000-8000-0000000000c1';
const SESSION_ID = '00000000-0000-4000-8000-0000000000b1';
const NOW = new Date('2026-12-02T10:00:00Z');

function clientWith(responses: readonly (Response | Error)[]) {
  const queue = [...responses];
  const fetchFn = vi.fn<typeof globalThis.fetch>(async () => {
    const next = queue.shift();
    if (next === undefined || next instanceof Error) {
      throw next ?? new Error('no response queued');
    }

    return next;
  });
  const client = new EnableBankingClient({
    signer: testSigner(() => NOW),
    fetchFn,
    now: () => NOW,
  });

  return { client, fetchFn };
}

function urlOf(fetchFn: ReturnType<typeof clientWith>['fetchFn'], call = 0): URL {
  return new URL(String(fetchFn.mock.calls[call]?.[0]));
}

function headerOf(
  fetchFn: ReturnType<typeof clientWith>['fetchFn'],
  name: string,
  call = 0,
): unknown {
  const init = fetchFn.mock.calls[call]?.[1];

  return new Headers(init?.headers).get(name);
}

describe('EnableBankingClient endpoints (fixtures)', () => {
  it('GET /aspsps?country=PL returns every ASPSP with its fields', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('aspsps-PL.json'))]);

    const aspsps = await client.listAspsps('PL');

    expect(urlOf(fetchFn).pathname).toBe('/aspsps');
    expect(urlOf(fetchFn).searchParams.get('country')).toBe('PL');
    expect(headerOf(fetchFn, 'authorization')).toMatch(/^Bearer eyJ/);
    expect(aspsps.map((a) => a.name)).toEqual([
      'Example Bank One',
      'Example Wallet',
      'Example Bank Headers',
    ]);
    expect(aspsps[2]?.required_psu_headers).toEqual(['Psu-Ip-Address', 'Psu-User-Agent']);
  });

  it('POST /auth sends the request body and returns the redirect url', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('auth-response.json'))]);
    const request = {
      access: { valid_until: '2027-04-28T10:00:00Z' },
      aspsp: { name: 'Example Bank One', country: 'PL' },
      state: 'state-1',
      redirect_url: 'https://app.example.test/cb',
      psu_type: 'personal' as const,
    };

    const response = await client.startAuth(request);

    expect(fetchFn.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(urlOf(fetchFn).pathname).toBe('/auth');
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toEqual(request);
    expect(headerOf(fetchFn, 'content-type')).toBe('application/json');
    expect(response.authorization_id).toBe('00000000-0000-4000-8000-0000000000a1');
  });

  it('POST /sessions exchanges the code and keeps every account id field', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('session.json'))]);

    const session = await client.createSession('code-1');

    expect(urlOf(fetchFn).pathname).toBe('/sessions');
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toEqual({ code: 'code-1' });
    expect(session.accounts[0]).toMatchObject({
      uid: UID,
      identification_hash: `hash-${UID}`,
      account_id: { iban: 'PL00000000000000000000000001', other: null },
    });
    expect(session.accounts[0]?.identification_hashes).toHaveLength(3);
  });

  it('GET /sessions/{id}', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('session.json'))]);

    const session = await client.getSession(SESSION_ID);

    expect(urlOf(fetchFn).pathname).toBe(`/sessions/${SESSION_ID}`);
    expect(session.access.valid_until).toBe('2027-04-28T10:00:00Z');
  });

  it('GET /accounts/{uid}/details', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('account-details.json'))]);

    const details = await client.getAccountDetails(UID);

    expect(urlOf(fetchFn).pathname).toBe(`/accounts/${UID}/details`);
    expect(details.currency).toBe('PLN');
  });

  it('GET /accounts/{uid}/balances returns every balance type', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('balances.json'))]);

    const balances = await client.getBalances(UID);

    expect(urlOf(fetchFn).pathname).toBe(`/accounts/${UID}/balances`);
    expect(balances.map((b) => b.balance_type)).toEqual(['ITAV', 'ITBD']);
  });

  it('GET /accounts/{uid}/transactions follows continuation_key and sends the query', async () => {
    const { client, fetchFn } = clientWith([
      jsonResponse(fixture('transactions-page-1.json')),
      jsonResponse(fixture('transactions-page-2.json')),
    ]);

    const rows = await client.getTransactions(UID, {
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      strategy: 'longest',
    });

    expect(rows.map((r) => r.entry_reference)).toEqual(['R1', 'R2', 'R3']);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(urlOf(fetchFn, 0).searchParams.get('continuation_key')).toBeNull();
    expect(urlOf(fetchFn, 0).searchParams.get('date_from')).toBe('2026-01-01');
    expect(urlOf(fetchFn, 0).searchParams.get('strategy')).toBe('longest');
    expect(urlOf(fetchFn, 1).searchParams.get('continuation_key')).toBe('key-page-2');
  });

  it('keeps duplicate Wise entry_reference rows and every id field (SYNC-002 builds the key)', async () => {
    const { client } = clientWith([jsonResponse(fixture('transactions-wise-duplicates.json'))]);

    const rows = await client.getTransactions(UID, {});

    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.entry_reference)).toEqual([
      '1.FEE-CARD-9',
      '1.FEE-CARD-9',
      '1.CARD-9',
    ]);
    expect(rows[0]).toMatchObject({
      transaction_id: null,
      reference_number: 'REF-A',
      booking_date: '2026-01-03',
    });
    expect(rows[2]?.status).toBe('PDNG');
  });

  it('stops a continuation_key that repeats', async () => {
    const page = { transactions: [], continuation_key: 'same' };
    const { client } = clientWith([jsonResponse(page), jsonResponse(page)]);

    await expect(client.getTransactions(UID, {})).rejects.toBeInstanceOf(BankProviderDataError);
  });

  it('DELETE /sessions/{id}', async () => {
    const { client, fetchFn } = clientWith([new Response(null, { status: 204 })]);

    await expect(client.deleteSession(SESSION_ID)).resolves.toBeUndefined();
    expect(urlOf(fetchFn).pathname).toBe(`/sessions/${SESSION_ID}`);
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBe('DELETE');
  });

  it('GET /application', async () => {
    const { client, fetchFn } = clientWith([jsonResponse({ name: 'Anon App' })]);

    await expect(client.getApplication()).resolves.toEqual({ name: 'Anon App' });
    expect(urlOf(fetchFn).pathname).toBe('/application');
  });
});

describe('EnableBankingClient PSU headers', () => {
  it('injects the required set on an account call', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('balances.json'))]);

    await client.getBalances(UID, {
      required: ['Psu-Ip-Address', 'Psu-User-Agent'],
      context: { 'psu-ip-address': '203.0.113.7', 'psu-user-agent': 'TestAgent/1.0' },
    });

    expect(headerOf(fetchFn, 'psu-ip-address')).toBe('203.0.113.7');
    expect(headerOf(fetchFn, 'psu-user-agent')).toBe('TestAgent/1.0');
  });

  it('sends no PSU header when none is required, and fails before sending when one is missing', async () => {
    const { client, fetchFn } = clientWith([jsonResponse(fixture('balances.json'))]);

    await client.getBalances(UID, { required: [], context: { 'psu-ip-address': '203.0.113.7' } });
    expect(headerOf(fetchFn, 'psu-ip-address')).toBeNull();

    await expect(
      client.getBalances(UID, { required: ['Psu-Ip-Address'], context: {} }),
    ).rejects.toBeInstanceOf(BankPsuContextError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

const ERROR_FIXTURES: readonly (readonly [string, number, Error])[] = [
  ['error-aspsp-rate-limit-exceeded.json', 429, new BankRateLimitedError(null)],
  ['error-expired-session.json', 422, new BankConsentEndedError('expired')],
  ['error-revoked-session.json', 422, new BankConsentEndedError('revoked')],
  ['error-closed-session.json', 422, new BankConsentEndedError('closed')],
  ['error-psu-header-not-provided.json', 400, new BankPsuContextError('missing')],
  ['error-psu-header-invalid.json', 400, new BankPsuContextError('invalid')],
  [
    'error-expired-authorization-code.json',
    422,
    new BankConsentFlowError('expired_authorization_code'),
  ],
  ['error-wrong-session-status.json', 422, new BankConsentFlowError('wrong_session_status')],
];

describe('EnableBankingClient failures', () => {
  it.each(ERROR_FIXTURES)(
    '%s through the client maps to the §1.9 domain error',
    async (name, status, expected) => {
      const { client } = clientWith([jsonResponse(fixture(name), status)]);

      await expect(client.getSession(SESSION_ID)).rejects.toEqual(expected);
    },
  );

  it.each(ERROR_FIXTURES)(
    '%s maps by its error code even when the HTTP status is unrelated (418)',
    async (name, _status, expected) => {
      const { client } = clientWith([jsonResponse(fixture(name), 418)]);

      await expect(client.getSession(SESSION_ID)).rejects.toEqual(expected);
    },
  );

  it('maps ASPSP_RATE_LIMIT_EXCEEDED on a 422 and on a 500 (not only on 429)', async () => {
    const body = fixture('error-aspsp-rate-limit-exceeded.json');
    const { client } = clientWith([jsonResponse(body, 422), jsonResponse(body, 500)]);

    await expect(client.getBalances(UID)).rejects.toEqual(new BankRateLimitedError(null));
    await expect(client.getBalances(UID)).rejects.toEqual(new BankRateLimitedError(null));
  });

  it('maps an EB error body to the domain error', async () => {
    const { client } = clientWith([jsonResponse(fixture('error-expired-session.json'), 422)]);

    await expect(client.getSession(SESSION_ID)).rejects.toEqual(
      new BankConsentEndedError('expired'),
    );
  });

  it('reads Retry-After on a 429', async () => {
    const { client } = clientWith([jsonResponse({}, 429, { 'Retry-After': '120' })]);

    await expect(client.getBalances(UID)).rejects.toEqual(
      new BankRateLimitedError(new Date(NOW.getTime() + 120_000)),
    );
  });

  it('maps 401 to provider auth, 5xx and network errors to transient', async () => {
    const { client } = clientWith([
      jsonResponse({}, 401),
      new Response('<html>bad gateway</html>', { status: 502 }),
      new TypeError('fetch failed'),
    ]);

    await expect(client.getApplication()).rejects.toBeInstanceOf(BankProviderAuthError);
    await expect(client.getApplication()).rejects.toEqual(new BankTransientError('HTTP 502'));
    await expect(client.getApplication()).rejects.toEqual(
      new BankTransientError('network TypeError'),
    );
  });
});
