import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BankConnectionId, EncryptedString } from '@power-budget/core';
import { WiseBankConnector } from './WiseBankConnector.js';
import type { Encryption } from '../../domain/auth/ports.js';

const FAKE_TOKEN = 'test-wise-api-token';
const FAKE_CONNECTION_ID = BankConnectionId.of('01900000-4c22-7c01-89e3-ee77a20bee1a');
const FAKE_ENCRYPTED = EncryptedString.of('encrypted-token');

const mockEncryption: Encryption = {
  encrypt: vi.fn(),
  decrypt: vi.fn(),
};

function mockFetchOnce(...responses: unknown[]) {
  let call = 0;
  globalThis.fetch = vi.fn().mockImplementation(() => {
    const data = responses[call++];

    return Promise.resolve({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: () => Promise.resolve(data),
    });
  });
}

describe('WiseBankConnector', () => {
  let connector: WiseBankConnector;

  beforeEach(() => {
    vi.resetAllMocks();
    connector = new WiseBankConnector(mockEncryption, 'https://api.wise.test');
    vi.mocked(mockEncryption.decrypt).mockResolvedValue(FAKE_TOKEN);
    vi.mocked(mockEncryption.encrypt).mockResolvedValue(FAKE_ENCRYPTED);
  });

  describe('listSupportedBanks', () => {
    it('returns a single Wise entry for the requested country', async () => {
      const result = await connector.listSupportedBanks('GB');

      expect(result).toEqual([
        {
          bankId: 'wise',
          name: 'Wise',
          countryCode: 'GB',
          logoUrl: 'https://wise.com/favicon.ico',
          provider: 'wise_personal',
        },
      ]);
    });
  });

  describe('initiateConsent', () => {
    it('returns the wise-connect URL and a unique ref without calling the API', async () => {
      const result = await connector.initiateConsent();

      expect(result.consentUrl).toBe('wise-connect://token-entry');
      expect(result.externalConsentRef).toMatch(
        /^wise-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it('never hands out the same ref twice (no shared pending ref)', async () => {
      const first = await connector.initiateConsent();
      const second = await connector.initiateConsent();

      expect(first.externalConsentRef).not.toBe('wise-pending');
      expect(second.externalConsentRef).not.toBe(first.externalConsentRef);
    });
  });

  describe('completeConsent', () => {
    it('encrypts the apiToken from callbackPayload and returns null expiry', async () => {
      const result = await connector.completeConsent({
        externalConsentRef: 'wise-0190a000-0000-4000-8000-000000000001',
        callbackPayload: { apiToken: FAKE_TOKEN },
      });

      expect(mockEncryption.encrypt).toHaveBeenCalledWith(FAKE_TOKEN);
      expect(result).toEqual({ consentToken: FAKE_ENCRYPTED, expiresAt: null });
    });

    it('throws when apiToken is absent from callbackPayload', async () => {
      await expect(
        connector.completeConsent({
          externalConsentRef: 'wise-0190a000-0000-4000-8000-000000000001',
          callbackPayload: {},
        }),
      ).rejects.toThrow('missing apiToken');
    });
  });

  describe('listAccounts', () => {
    it('F13: asks the gate before each of its two requests and stops at the first refusal', async () => {
      mockFetchOnce([{ id: 111, type: 'personal' }], []);
      let asked = 0;

      const result = await connector.listAccounts(
        FAKE_CONNECTION_ID,
        FAKE_ENCRYPTED,
        null,
        async () => {
          asked += 1;

          return asked === 1;
        },
      );

      expect(result).toEqual([]);
      expect(asked).toBe(2);
      expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(1);
    });

    it('F13: makes no request when the gate refuses the first one', async () => {
      mockFetchOnce();

      await connector.listAccounts(FAKE_CONNECTION_ID, FAKE_ENCRYPTED, null, async () => false);

      expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();
    });

    it('fetches personal profile and borderless accounts, maps each balance to RawBankAccount', async () => {
      const profiles = [
        { id: 111, type: 'personal' },
        { id: 222, type: 'business' },
      ];
      const accounts = [
        {
          id: 99,
          balances: [
            {
              currency: 'USD',
              amount: { value: 150.5, currency: 'USD' },
              bankDetails: { iban: null },
            },
            {
              currency: 'PLN',
              amount: { value: 500.0, currency: 'PLN' },
              bankDetails: { iban: 'PL61109010140000071219812874' },
            },
          ],
        },
      ];

      mockFetchOnce(profiles, accounts);

      const result = await connector.listAccounts(FAKE_CONNECTION_ID, FAKE_ENCRYPTED);

      expect(mockEncryption.decrypt).toHaveBeenCalledWith(FAKE_ENCRYPTED);
      const fetchMock = vi.mocked(globalThis.fetch);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/v1/profiles');
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
        '/v2/borderless-accounts?profileId=111',
      );

      expect(result).toEqual([
        {
          externalId: '99-USD',
          name: 'Wise USD',
          iban: null,
          currency: 'USD',
          balanceMinor: 15050n,
        },
        {
          externalId: '99-PLN',
          name: 'Wise PLN',
          iban: 'PL61109010140000071219812874',
          currency: 'PLN',
          balanceMinor: 50000n,
        },
      ]);
    });

    it('returns empty array when no personal profile exists', async () => {
      mockFetchOnce([{ id: 222, type: 'business' }]);

      const result = await connector.listAccounts(FAKE_CONNECTION_ID, FAKE_ENCRYPTED);

      expect(result).toEqual([]);
    });
  });

  describe('fetchTransactions', () => {
    it('fetches profile then statement, maps transactions to RawTransaction', async () => {
      const profiles = [{ id: 111, type: 'personal' }];
      const statement = {
        transactions: [
          {
            type: 'DEBIT',
            date: '2024-01-15T10:00:00Z',
            amount: { value: -25.99, currency: 'USD' },
            details: { description: 'Netflix', paymentReference: '' },
            referenceNumber: 'REF-001',
          },
          {
            type: 'CREDIT',
            date: '2024-01-16T12:00:00Z',
            amount: { value: 100.0, currency: 'USD' },
            details: { description: '', paymentReference: 'Salary payment' },
            referenceNumber: 'REF-002',
          },
        ],
      };

      mockFetchOnce(profiles, statement);

      const result = await connector.fetchTransactions({
        account: { externalId: '99-USD' },
        consent: FAKE_ENCRYPTED,
        dateFrom: new Date('2024-01-01T00:00:00Z'),
        strategy: 'default',
        psu: null,
      });

      const fetchMock = vi.mocked(globalThis.fetch);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const statementUrl = String(fetchMock.mock.calls[1]?.[0]);
      expect(statementUrl).toContain('/v3/profiles/111/borderless-accounts/99/statement.json');
      expect(statementUrl).toContain('currency=USD');
      expect(statementUrl).toContain('intervalStart=2024-01-01T00:00:00Z');

      expect(result).toEqual([
        {
          accountExternalId: '99-USD',
          status: 'booked',
          entryReference: 'REF-001',
          bookingDate: '2024-01-15',
          valueDate: null,
          transactionDate: null,
          amountMinor: -2599n,
          currency: 'USD',
          direction: 'debit',
          originalAmount: null,
          counterpartyName: null,
          counterpartyIban: null,
          remittance: 'Netflix',
          mcc: null,
          bankTxCode: null,
          balanceAfter: null,
        },
        {
          accountExternalId: '99-USD',
          status: 'booked',
          entryReference: 'REF-002',
          bookingDate: '2024-01-16',
          valueDate: null,
          transactionDate: null,
          amountMinor: 10000n,
          currency: 'USD',
          direction: 'credit',
          originalAmount: null,
          counterpartyName: null,
          counterpartyIban: null,
          remittance: 'Salary payment',
          mcc: null,
          bankTxCode: null,
          balanceAfter: null,
        },
      ]);
    });

    it('falls back to paymentReference when description is empty', async () => {
      const profiles = [{ id: 111, type: 'personal' }];
      const statement = {
        transactions: [
          {
            type: 'CREDIT',
            date: '2024-03-01T08:00:00Z',
            amount: { value: 200.0, currency: 'EUR' },
            details: { paymentReference: 'Freelance invoice' },
            referenceNumber: 'REF-003',
          },
        ],
      };

      mockFetchOnce(profiles, statement);

      const result = await connector.fetchTransactions({
        account: { externalId: '99-EUR' },
        consent: FAKE_ENCRYPTED,
        dateFrom: new Date('2024-01-01T00:00:00Z'),
        strategy: 'default',
        psu: null,
      });

      expect(result[0]?.remittance).toBe('Freelance invoice');
    });

    it('returns empty array when no personal profile exists', async () => {
      mockFetchOnce([{ id: 222, type: 'business' }]);

      const result = await connector.fetchTransactions({
        account: { externalId: '99-USD' },
        consent: FAKE_ENCRYPTED,
        dateFrom: new Date('2024-01-01T00:00:00Z'),
        strategy: 'default',
        psu: null,
      });

      expect(result).toEqual([]);
    });
  });

  describe('fetchBalances', () => {
    it('returns the available balance of the requested currency in minor units', async () => {
      const profiles = [{ id: 111, type: 'personal' }];
      const accounts = [
        {
          id: 99,
          balances: [
            { currency: 'PLN', amount: { value: 500.1, currency: 'PLN' } },
            { currency: 'EUR', amount: { value: 12.34, currency: 'EUR' } },
          ],
        },
      ];
      mockFetchOnce(profiles, accounts);

      const result = await connector.fetchBalances({
        account: { externalId: '99-EUR' },
        consent: FAKE_ENCRYPTED,
        psu: null,
      });

      expect(result).toEqual([
        {
          accountExternalId: '99-EUR',
          amount: { amountMinor: 1234n, currency: 'EUR' },
          balanceType: 'ITAV',
          referenceDate: null,
        },
      ]);
    });

    it('returns an empty list when the currency balance does not exist', async () => {
      mockFetchOnce([{ id: 111, type: 'personal' }], [{ id: 99, balances: [] }]);

      const result = await connector.fetchBalances({
        account: { externalId: '99-USD' },
        consent: FAKE_ENCRYPTED,
        psu: null,
      });

      expect(result).toEqual([]);
    });
  });

  describe('getConsentStatus', () => {
    it('reports an accepted token as active with no end date', async () => {
      mockFetchOnce([{ id: 111, type: 'personal' }]);

      await expect(connector.getConsentStatus(FAKE_ENCRYPTED)).resolves.toEqual({
        status: 'active',
        validUntil: null,
      });
    });

    it('reports a rejected token as revoked', async () => {
      globalThis.fetch = vi
        .fn()
        .mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized' });

      await expect(connector.getConsentStatus(FAKE_ENCRYPTED)).resolves.toEqual({
        status: 'revoked',
        validUntil: null,
      });
    });

    it('throws on any other failure', async () => {
      globalThis.fetch = vi
        .fn()
        .mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable' });

      await expect(connector.getConsentStatus(FAKE_ENCRYPTED)).rejects.toThrow(
        'Wise API error: 503',
      );
    });
  });

  describe('refreshConsent', () => {
    it('throws because Wise tokens do not expire', async () => {
      await expect(connector.refreshConsent()).rejects.toThrow('Wise tokens do not expire');
    });
  });

  describe('disconnect', () => {
    it('resolves without error (no-op)', async () => {
      await expect(connector.disconnect()).resolves.toBeUndefined();
    });
  });
});
