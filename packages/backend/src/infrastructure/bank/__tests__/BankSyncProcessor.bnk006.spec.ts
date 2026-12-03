import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { createMock } from '@golevelup/ts-vitest';
import { UnrecoverableError } from 'bullmq';
import {
  BankAccountId,
  BankConnectionId,
  EncryptedString,
  HouseholdId,
  IsoDate,
  SyncRunId,
  UserId,
} from '@power-budget/core';
import type {
  BankAccountRepository,
  BankConnectionRepository,
  BankConnector,
  BankConnectorRegistry,
  FetchTransactionsInput,
  SyncRunRepository,
} from '../../../domain/bank/ports.js';
import type { PsuContext, RawTransaction } from '../../../domain/bank/entities.js';
import type { IngestBankTransactionsUseCase } from '../../../application/transactions/use-cases/IngestBankTransactionsUseCase.js';
import {
  BankConsentEndedError,
  BankRateLimitedError,
  BankTransientError,
} from '../../../domain/bank/errors.js';
import { CONNECTION_WIDE_REQUEST } from '../../../domain/bank/ports.js';
import { BankSyncProcessor, type BankSyncJobPayload } from '../BankSyncProcessor.js';
import { InMemoryFetchLedger } from '../../../test/doubles/InMemoryFetchLedger.js';
import { makeBankSyncJob } from '../../../test/doubles/bankSyncJob.js';
import { testUuid } from '../../../test/doubles/testUuid.js';
import { makeBankAccount, makeBankConnection } from '../../../test/doubles/transactions.js';

const CONNECTION_ID = BankConnectionId.of('01900000-78db-7ecf-8203-561e43789f28');
const HOUSEHOLD_ID = HouseholdId.of('01900000-b56d-7643-8d0f-31b1680a84b6');
const SYNC_RUN_ID = SyncRunId.of('01900000-bc3f-7172-888b-8556e34db1e3');
const HOUR_MS = 3600 * 1000;
const DAY0 = Date.parse('2026-11-10T00:00:00Z');
const PSU: PsuContext = { ipAddress: '203.0.113.7', userAgent: 'agent', acceptLanguage: 'pl' };

function at(hours: number): Date {
  return new Date(DAY0 + hours * HOUR_MS);
}

function tx(reference: string): RawTransaction {
  return {
    accountExternalId: 'ext-1',
    status: 'booked',
    entryReference: reference,
    bookingDate: IsoDate.of('2026-11-09'),
    valueDate: null,
    transactionDate: null,
    amountMinor: -500n,
    currency: 'PLN',
    direction: 'debit',
    originalAmount: null,
    counterpartyName: null,
    counterpartyIban: null,
    remittance: '',
    mcc: null,
    bankTxCode: null,
    balanceAfter: null,
  };
}

/** A provider that counts every call, asks the gate like the real one, and fails or answers as scripted. */
class InstrumentedConnector {
  listCalls = 0;
  balanceCalls = 0;
  /** Balance requests of a scheduled slot (fetchBalances), apart from those of a listing. */
  refreshCalls = 0;
  fetchCalls = 0;
  listPsu: (PsuContext | null)[] = [];
  fetchPsu: (PsuContext | null)[] = [];
  failure: Error | null = null;
  rows: RawTransaction[] = [];
  rejectedByProvider = 0;
  pages = 1;
  /** A provider whose listing starts with a connection-wide request (a session or profile lookup). */
  wideLookup = false;
  externalIds = ['ext-1'];
  quarantinedSeen: ReadonlySet<string> | undefined;
  onRequest: () => void = () => undefined;

  asConnector(): BankConnector {
    const connector = createMock<BankConnector>();
    connector.listAccounts.mockImplementation(async (_id, _consent, psu, gate) => {
      this.listCalls += 1;
      this.listPsu.push(psu ?? null);
      const accounts = [];
      if (this.wideLookup && gate !== undefined) {
        await gate(CONNECTION_WIDE_REQUEST, 'listing');
      }
      for (const externalId of this.externalIds) {
        const allowed = gate === undefined || (await gate(externalId, 'balance'));
        this.balanceCalls += allowed ? 1 : 0;
        accounts.push({
          externalId,
          name: 'Main',
          iban: null,
          currency: 'PLN',
          balanceMinor: allowed ? 0n : null,
        });
      }

      return accounts;
    });
    connector.fetchBalances.mockImplementation(async () => {
      this.refreshCalls += 1;
      this.onRequest();

      return [];
    });
    connector.fetchTransactions.mockImplementation(async (input: FetchTransactionsInput) => {
      this.fetchPsu.push(input.psu);
      this.quarantinedSeen = input.quarantined;
      for (let page = 0; page < this.pages; page += 1) {
        if (input.gate !== undefined && !(await input.gate(input.account.externalId))) {
          return this.rows;
        }
        this.onRequest();
        this.fetchCalls += 1;
        if (this.failure !== null) {
          throw this.failure;
        }
      }
      for (let i = 0; i < this.rejectedByProvider; i += 1) {
        input.onRejectedRow?.({ index: i, reason: 'malformed amount', fingerprint: `fp-${i}` });
      }

      return this.rows;
    });

    return connector;
  }
}

describe('BankSyncProcessor hardening (BNK-006)', () => {
  let clock: Date;
  let ledger: InMemoryFetchLedger;
  let provider: InstrumentedConnector;
  let accounts: ReturnType<typeof createMock<BankAccountRepository>>;
  let connectionRepo: ReturnType<typeof createMock<BankConnectionRepository>>;
  let syncRunRepo: ReturnType<typeof createMock<SyncRunRepository>>;
  let ingest: ReturnType<typeof createMock<IngestBankTransactionsUseCase>>;
  let processor: BankSyncProcessor;

  function job(overrides: Partial<BankSyncJobPayload> = {}) {
    return makeBankSyncJob({
      connectionId: CONNECTION_ID,
      householdId: HOUSEHOLD_ID,
      trigger: 'scheduled',
      attended: false,
      ...overrides,
    });
  }

  beforeEach(() => {
    clock = at(6);
    ledger = new InMemoryFetchLedger();
    provider = new InstrumentedConnector();
    connectionRepo = createMock<BankConnectionRepository>();
    connectionRepo.findById.mockResolvedValue(
      makeBankConnection({
        id: CONNECTION_ID,
        householdId: HOUSEHOLD_ID,
        userId: UserId.of(testUuid('user-1')),
        encryptedConsent: EncryptedString.of('enc'),
      }),
    );
    connectionRepo.markReconnectRequired.mockResolvedValue(undefined);
    syncRunRepo = createMock<SyncRunRepository>();
    syncRunRepo.start.mockResolvedValue(SYNC_RUN_ID);
    syncRunRepo.lastSuccessfulAt.mockResolvedValue(null);
    syncRunRepo.finish.mockResolvedValue(undefined);
    accounts = createMock<BankAccountRepository>();
    accounts.recordIgnoredRows.mockResolvedValue(0);
    accounts.upsertAll.mockResolvedValue(undefined);
    accounts.fetchCursor.mockResolvedValue(null);
    accounts.saveFetchCursor.mockResolvedValue(undefined);
    accounts.saveBalance.mockResolvedValue(undefined);
    accounts.listByConnection.mockResolvedValue([
      makeBankAccount({
        id: BankAccountId.of(testUuid('acc-1')),
        externalId: 'ext-1',
        balanceAsOf: at(5),
      }),
    ]);
    const registry = createMock<BankConnectorRegistry>();
    registry.resolve.mockReturnValue(provider.asConnector());
    ingest = createMock<IngestBankTransactionsUseCase>();
    ingest.execute.mockResolvedValue(undefined);
    processor = new BankSyncProcessor(
      connectionRepo,
      accounts,
      syncRunRepo,
      registry,
      ingest,
      ledger,
      () => clock,
    );
  });

  describe('PSD2 fetch limit', () => {
    it('allows the 4th unattended run in 24 h and skips the 5th without calling the bank', async () => {
      for (const hour of [6, 12, 18, 23]) {
        clock = at(hour);
        await processor.process(job());
      }
      expect(provider.fetchCalls).toBe(4);

      clock = at(23.5);
      await processor.process(job());

      expect(provider.fetchCalls).toBe(4);
    });

    it('counts a rolling 24 h across midnight, not a calendar day', async () => {
      for (const hour of [6, 12, 18, 23]) {
        clock = at(hour);
        await processor.process(job());
      }

      clock = at(24.5); // 00:30 next day: still inside 24 h of the 06:00 run
      await processor.process(job());
      expect(provider.fetchCalls).toBe(4);

      clock = at(30.1); // the 06:00 run left the window
      await processor.process(job());
      expect(provider.fetchCalls).toBe(5);
    });

    it('counts retries of a failing fetch against the same quota', async () => {
      provider.failure = new BankTransientError('timeout');
      for (const minute of [0, 1, 11, 71]) {
        clock = new Date(at(6).getTime() + minute * 60 * 1000);
        await expect(processor.process(job())).rejects.toBeInstanceOf(BankTransientError);
      }
      clock = at(8);
      await processor.process(job());

      expect(provider.fetchCalls).toBe(4);
    });

    it('does not count or limit attended (manual) runs, and sends the PSU context', async () => {
      for (let i = 0; i < 6; i += 1) {
        await processor.process(job({ trigger: 'manual', attended: true, psu: PSU }));
      }
      expect(provider.fetchCalls).toBe(6);
      expect(provider.fetchPsu.every((p) => p === PSU)).toBe(true);
      expect(provider.listPsu.every((p) => p === PSU)).toBe(true);

      await processor.process(job());

      expect(provider.fetchCalls).toBe(7);
      expect(provider.fetchPsu[6]).toBeNull();
    });

    it('treats a rate-limit answer as "defer": no BullMQ retry, no calls for 6 h, then again', async () => {
      provider.failure = new BankRateLimitedError(null);
      await expect(processor.process(job())).rejects.toBeInstanceOf(UnrecoverableError);
      expect(provider.fetchCalls).toBe(1);

      provider.failure = null;
      clock = at(11.5);
      await processor.process(job());
      expect(provider.fetchCalls).toBe(1);

      clock = at(12.1);
      await processor.process(job());
      expect(provider.fetchCalls).toBe(2);
    });
  });

  describe('ended consent', () => {
    it.each(['expired', 'revoked', 'closed'] as const)(
      'moves the connection to reconnect_required on a %s consent and stops retries',
      async (reason) => {
        provider.failure = new BankConsentEndedError(reason);

        await expect(processor.process(job())).rejects.toBeInstanceOf(UnrecoverableError);

        expect(connectionRepo.markReconnectRequired).toHaveBeenCalledExactlyOnceWith(
          CONNECTION_ID,
          { householdId: HOUSEHOLD_ID },
        );
      },
    );
  });

  describe('malformed provider rows', () => {
    it('quarantines the bad rows, ingests the rest and finishes the run ok', async () => {
      provider.rows = [tx('a'), tx('b')];
      provider.rejectedByProvider = 2;

      await processor.process(job());

      expect(ingest.execute).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ rawTransactions: provider.rows }),
      );
      expect(syncRunRepo.finish).toHaveBeenCalledExactlyOnceWith(SYNC_RUN_ID, {
        ok: true,
        fetched: 2,
        watermarkAt: clock,
      });
    });
  });

  describe('quarantine log', () => {
    it('names the row index and never the provider reason', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      provider.rows = [tx('a')];
      provider.rejectedByProvider = 1;

      await processor.process(job());

      expect(warn).toHaveBeenCalledWith({
        event: 'bank_row_quarantined',
        accountId: testUuid('acc-1'),
        rowIndex: 0,
      });
    });
  });

  describe('review rounds 1 and 2', () => {
    const ACC_1 = BankAccountId.of(testUuid('acc-1'));
    const ACC_2 = BankAccountId.of(testUuid('acc-2'));

    async function exhaust(accountId: BankAccountId, times = 4): Promise<void> {
      for (let i = 0; i < times; i += 1) {
        await ledger.reserveUnattended({
          householdId: HOUSEHOLD_ID,
          accountId,
          connectionId: CONNECTION_ID,
          at: at(5),
          callKind: 'transactions',
          attended: false,
          httpStatus: null,
          errorCode: null,
          syncRunId: null,
        });
      }
    }

    function newAccountProcessor(connector: BankConnector): BankSyncProcessor {
      accounts.listByConnection
        .mockResolvedValueOnce([])
        .mockResolvedValue([makeBankAccount({ id: ACC_1, externalId: 'ext-1' })]);
      const registry = createMock<BankConnectorRegistry>();
      registry.resolve.mockReturnValue(connector);

      return new BankSyncProcessor(
        connectionRepo,
        accounts,
        syncRunRepo,
        registry,
        ingest,
        ledger,
        () => clock,
      );
    }

    it('F1/F8: an unattended sync reserves exactly one request and fetches no balance', async () => {
      await processor.process(job());

      expect(ledger.entries).toHaveLength(1);
      expect(provider.balanceCalls).toBe(0);
      expect(provider.fetchCalls).toBe(1);
    });

    it('F1/F8: every page of a paginated fetch is reserved against the same quota', async () => {
      provider.pages = 3;
      await exhaust(ACC_1, 2);

      await processor.process(job());

      expect(provider.fetchCalls).toBe(2);
      expect(ledger.entries.filter((e) => e.accountId === ACC_1)).toHaveLength(4);
      expect(syncRunRepo.finish).toHaveBeenCalledExactlyOnceWith(SYNC_RUN_ID, {
        ok: false,
        fetched: 0,
        error: 'partial: 1 account(s) incomplete, no PSD2 quota',
      });
    });

    it('F8: an attended sync with PSU reserves its balance request and its page, both attended', async () => {
      await processor.process(job({ trigger: 'manual', attended: true, psu: PSU }));

      expect(provider.balanceCalls).toBe(1);
      expect(ledger.entries.map((e) => e.attended)).toEqual([true, true]);
    });

    it('F2/F9: a first-seen account has no balance request; its listing is charged and its page reserved before the fetch', async () => {
      let reservedAtFetch = -1;
      provider.wideLookup = true;
      provider.onRequest = () => {
        reservedAtFetch = ledger.entries.length;
      };
      const connector = provider.asConnector();

      await newAccountProcessor(connector).process(
        job({ trigger: 'manual', attended: true, psu: PSU }),
      );

      expect(provider.balanceCalls).toBe(0);
      // the listing request is charged to the new account, then its page is reserved
      expect(reservedAtFetch).toBe(2);
    });

    it('F2: a new account without quota is not fetched', async () => {
      await exhaust(ACC_1);

      await newAccountProcessor(provider.asConnector()).process(job());

      expect(provider.fetchCalls).toBe(0);
    });

    it('F3: a run that skipped an account finishes not-ok, so the watermark stays', async () => {
      await exhaust(ACC_1);

      await processor.process(job());

      expect(syncRunRepo.finish).toHaveBeenCalledExactlyOnceWith(SYNC_RUN_ID, {
        ok: false,
        fetched: 0,
        error: 'partial: 1 account(s) incomplete, no PSD2 quota',
      });
    });

    it('F4: rejected rows are persisted by fingerprint for the account', async () => {
      provider.rejectedByProvider = 2;
      accounts.recordIgnoredRows.mockResolvedValue(2);

      await processor.process(job());

      expect(accounts.recordIgnoredRows).toHaveBeenCalledExactlyOnceWith(
        ACC_1,
        [
          { index: 0, reason: 'malformed amount', fingerprint: 'fp-0' },
          { index: 1, reason: 'malformed amount', fingerprint: 'fp-1' },
        ],
        clock,
        { householdId: HOUSEHOLD_ID },
      );
    });

    it('F10: the stored fingerprints of the account are handed to the fetch', async () => {
      accounts.ignoredFingerprints.mockResolvedValue(new Set(['fp-9']));

      await processor.process(job());

      expect(provider.quarantinedSeen).toEqual(new Set(['fp-9']));
    });

    it('F5: a connection past its expiresAt goes to reconnect_required without a bank call', async () => {
      connectionRepo.findById.mockResolvedValue(
        makeBankConnection({
          id: CONNECTION_ID,
          householdId: HOUSEHOLD_ID,
          userId: UserId.of(testUuid('user-1')),
          encryptedConsent: EncryptedString.of('enc'),
          expiresAt: at(5),
        }),
      );

      await processor.process(job());

      expect(connectionRepo.markReconnectRequired).toHaveBeenCalledExactlyOnceWith(CONNECTION_ID, {
        householdId: HOUSEHOLD_ID,
      });
      expect(provider.listCalls).toBe(0);
      expect(provider.fetchCalls).toBe(0);
    });

    it('F6: a manual job without PSU context counts against the unattended quota', async () => {
      for (let i = 0; i < 5; i += 1) {
        await processor.process(job({ trigger: 'manual', attended: true }));
      }

      expect(provider.fetchCalls).toBe(4);
      expect(ledger.entries.every((e) => !e.attended)).toBe(true);
    });

    it('F11: a PSU context with a blank part counts as unattended and is not sent', async () => {
      const blank = { ...PSU, userAgent: ' ' };
      for (let i = 0; i < 5; i += 1) {
        await processor.process(job({ trigger: 'manual', attended: true, psu: blank }));
      }

      expect(provider.fetchCalls).toBe(4);
      expect(provider.fetchPsu.every((p) => p === null)).toBe(true);
    });

    it('F7: an account without quota does not consume the quota of another one', async () => {
      provider.externalIds = ['ext-1', 'ext-2'];
      accounts.listByConnection.mockResolvedValue([
        makeBankAccount({ id: ACC_1, externalId: 'ext-1', balanceAsOf: at(5) }),
        makeBankAccount({ id: ACC_2, externalId: 'ext-2', balanceAsOf: at(5) }),
      ]);
      await exhaust(ACC_2);

      await processor.process(job());

      expect(ledger.entries.filter((e) => e.accountId === ACC_1)).toHaveLength(1);
      expect(ledger.entries.filter((e) => e.accountId === ACC_2)).toHaveLength(4);
      expect(provider.fetchCalls).toBe(1);
    });
  });
});
