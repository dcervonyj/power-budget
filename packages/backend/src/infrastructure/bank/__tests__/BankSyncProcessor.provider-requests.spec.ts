import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import {
  BankConnectionId,
  EncryptedString,
  HouseholdId,
  SyncRunId,
  UserId,
} from '@power-budget/core';
import type { Encryption } from '../../../domain/auth/ports.js';
import type {
  BankConnectionRepository,
  BankConnectorRegistry,
  SyncRunRepository,
} from '../../../domain/bank/ports.js';
import type { PsuContext } from '../../../domain/bank/entities.js';
import type { IngestBankTransactionsUseCase } from '../../../application/transactions/use-cases/IngestBankTransactionsUseCase.js';
import { EnableBankingBankConnector } from '../enable-banking/EnableBankingBankConnector.js';
import { EnableBankingClient } from '../enable-banking/EnableBankingClient.js';
import {
  fixture,
  fixtureAs,
  jsonResponse,
  testExponentSource,
  testSigner,
} from '../enable-banking/test-support.js';
import { BankSyncProcessor, type BankSyncJobPayload } from '../BankSyncProcessor.js';
import { InMemoryBankAccountRepository } from '../../../test/doubles/InMemoryBankAccountRepository.js';
import { InMemoryFetchLedger } from '../../../test/doubles/InMemoryFetchLedger.js';
import { makeBankSyncJob } from '../../../test/doubles/bankSyncJob.js';
import { testUuid } from '../../../test/doubles/testUuid.js';
import { makeBankConnection } from '../../../test/doubles/transactions.js';

const CONNECTION_ID = BankConnectionId.of('01900000-78db-7ecf-8203-561e43789f28');
const HOUSEHOLD_ID = HouseholdId.of('01900000-b56d-7643-8d0f-31b1680a84b6');
const SESSION = '00000000-0000-4000-8000-0000000000b3';
const UID = '00000000-0000-4000-8000-0000000000e1';
const HOUR_MS = 3600 * 1000;
const DAY0 = Date.parse('2026-11-10T00:00:00Z');
const PSU: PsuContext = { ipAddress: '203.0.113.7', userAgent: 'agent', acceptLanguage: 'pl' };
const NOW = new Date('2026-12-02T10:00:00Z');

function at(hours: number): Date {
  return new Date(DAY0 + hours * HOUR_MS);
}

class FakeEncryption implements Encryption {
  async encrypt(plaintext: string): Promise<EncryptedString> {
    return EncryptedString.of(`enc:${Buffer.from(plaintext).toString('base64')}`);
  }

  async decrypt(ciphertext: EncryptedString): Promise<string> {
    return Buffer.from(ciphertext.slice(4), 'base64').toString('utf8');
  }
}

/** The bank API: every HTTP request is recorded, so the tests count what really left the process. */
class InstrumentedBank {
  readonly requests: { path: string; continuationKey: string | null; dateFrom: string | null }[] =
    [];
  pages = 1;
  badRow = false;

  fetchFn = vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = new URL(String(input));
    this.requests.push({
      path: url.pathname,
      continuationKey: url.searchParams.get('continuation_key'),
      dateFrom: url.searchParams.get('date_from'),
    });
    if (url.pathname.endsWith(`/sessions/${SESSION}`)) {
      return jsonResponse(fixture('session-pko.json'));
    }
    if (url.pathname.endsWith('/balances')) {
      return jsonResponse(fixture('balances.json'));
    }
    if (url.pathname.endsWith('/transactions')) {
      return jsonResponse(this.page(url.searchParams.get('continuation_key')));
    }
    throw new Error(`unexpected request ${url.pathname}`);
  });

  count(suffix: string): number {
    return this.requests.filter((r) => r.path.endsWith(suffix)).length;
  }

  private page(key: string | null): object {
    const [first] = fixtureAs<{ transactions: object[] }>('transactions-pko.json').transactions;
    const number = key === null ? 1 : Number(key.slice(1)) + 1;
    const good = {
      ...first,
      status: 'BOOK',
      entry_reference: `R${number}`,
      transaction_id: `T${number}`,
    };
    const bad = {
      ...first,
      status: 'BOOK',
      transaction_amount: { currency: 'PLN', amount: '1.234' },
    };
    const transactions = this.badRow && number === 1 ? [bad, good] : [good];

    return {
      transactions,
      continuation_key: number < this.pages ? `k${number}` : null,
    };
  }
}

describe('BankSyncProcessor provider requests (BNK-006 round 3)', () => {
  let clock: Date;
  let bank: InstrumentedBank;
  let ledger: InMemoryFetchLedger;
  let accounts: InMemoryBankAccountRepository;
  let syncRunRepo: ReturnType<typeof createMock<SyncRunRepository>>;
  let ingest: ReturnType<typeof createMock<IngestBankTransactionsUseCase>>;
  let processor: BankSyncProcessor;
  let connectionRepo: ReturnType<typeof createMock<BankConnectionRepository>>;
  let leaseHeld: boolean;

  function job(overrides: Partial<BankSyncJobPayload> = {}) {
    return makeBankSyncJob({
      connectionId: CONNECTION_ID,
      householdId: HOUSEHOLD_ID,
      trigger: 'scheduled',
      attended: false,
      ...overrides,
    });
  }

  async function run(hours: number, overrides: Partial<BankSyncJobPayload> = {}): Promise<void> {
    clock = at(hours);
    await processor.process(job(overrides));
  }

  async function knowAccount(): Promise<void> {
    await accounts.upsertAll(
      [{ externalId: UID, name: 'Anon PKO', iban: null, currency: 'PLN', balanceMinor: null }],
      CONNECTION_ID,
      UserId.of(testUuid('user-1')),
      { householdId: HOUSEHOLD_ID },
    );
  }

  /** Every request that left for the bank, listing included, equals what the ledger granted. */
  function expectRequestsEqualReservations(): void {
    expect(bank.requests.length).toBe(ledger.entries.length);
  }

  beforeEach(async () => {
    clock = at(6);
    bank = new InstrumentedBank();
    ledger = new InMemoryFetchLedger();
    accounts = new InMemoryBankAccountRepository();
    const encryption = new FakeEncryption();
    const client = new EnableBankingClient({
      signer: testSigner(() => NOW),
      fetchFn: bank.fetchFn,
      now: () => NOW,
    });
    const connector = new EnableBankingBankConnector(
      client,
      encryption,
      'server-secret',
      testExponentSource(),
      () => NOW,
    );
    const consent = await encryption.encrypt(
      JSON.stringify({
        v: 1,
        sessionId: SESSION,
        aspsp: { name: 'PKO Bank Polski', country: 'PL' },
        requiredPsuHeaders: [],
      }),
    );
    leaseHeld = false;
    connectionRepo = createMock<BankConnectionRepository>();
    connectionRepo.tryAcquireSyncLock.mockImplementation(async () => {
      const free = !leaseHeld;
      leaseHeld = true;

      return free;
    });
    connectionRepo.releaseSyncLock.mockImplementation(async () => {
      leaseHeld = false;
    });
    connectionRepo.setNeedsAttendedSync.mockResolvedValue(undefined);
    connectionRepo.findById.mockResolvedValue(
      makeBankConnection({
        id: CONNECTION_ID,
        householdId: HOUSEHOLD_ID,
        userId: UserId.of(testUuid('user-1')),
        encryptedConsent: consent,
      }),
    );
    syncRunRepo = createMock<SyncRunRepository>();
    syncRunRepo.start.mockResolvedValue(SyncRunId.of('01900000-bc3f-7172-888b-8556e34db1e3'));
    syncRunRepo.lastSuccessfulAt.mockResolvedValue(null);
    syncRunRepo.finish.mockResolvedValue(undefined);
    ingest = createMock<IngestBankTransactionsUseCase>();
    ingest.execute.mockResolvedValue(undefined);
    const registry = createMock<BankConnectorRegistry>();
    registry.resolve.mockReturnValue(connector);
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

  describe('F1/F8: one budget over every endpoint', () => {
    it('an attended sync of a known account (session, balance, 2 pages) reserves each of its 4 requests', async () => {
      await knowAccount();
      bank.pages = 2;

      await run(6, { trigger: 'manual', attended: true, psu: PSU });

      expect(bank.requests).toHaveLength(4);
      expectRequestsEqualReservations();
    });

    it('unattended: the 5th request in 24 h is refused and never reaches the bank', async () => {
      await knowAccount();
      for (const hour of [6, 12, 18, 23]) {
        await run(hour);
      }
      expect(bank.requests).toHaveLength(4);
      expectRequestsEqualReservations();

      await run(23.5);

      expect(bank.requests).toHaveLength(4);
      expect(ledger.entries.filter((e) => !e.attended)).toHaveLength(4);
    });

    it('unattended runs of a known account never ask for the listing; the unknown balance is fetched once', async () => {
      await knowAccount();

      await run(6);

      expect(bank.count(`/sessions/${SESSION}`)).toBe(0);
      expect(bank.count('/balances')).toBe(1);
      expect(bank.count('/transactions')).toBe(1);
    });
  });

  describe('F2/F9/F14: a first-seen account', () => {
    it('is listed once, charged for it, fetched without a balance and stored with an unknown one', async () => {
      await run(6, { trigger: 'manual', attended: true, psu: PSU });

      expect(bank.count(`/sessions/${SESSION}`)).toBe(1);
      expect(bank.count('/balances')).toBe(0);
      expect(accounts.accounts.map((a) => a.balanceMinor)).toEqual([null]);
      expectRequestsEqualReservations();
    });

    it('is not fetched again once the budget is spent: 0 requests, calls equal reservations', async () => {
      await run(6, { trigger: 'manual', attended: true, psu: PSU }); // listing (charged) + page
      await run(7); // a page, then the unknown balance (unattended 1, 2)
      await run(8); // a page (3)
      await run(9); // a page (4)
      const before = bank.requests.length;
      expect(before).toBe(6);

      await run(10);

      expect(bank.requests).toHaveLength(before);
      expectRequestsEqualReservations();
    });
  });

  describe('F12: a fetch of more pages than the budget resumes where it stopped', () => {
    it('fetches 6 pages over two runs, each page once, never page 1 twice', async () => {
      await knowAccount();
      bank.pages = 6;

      await run(6);
      await run(31);

      const keys = bank.requests.filter((r) => r.path.endsWith('/transactions'));
      expect(keys.map((r) => r.continuationKey)).toEqual([null, 'k1', 'k2', 'k3', 'k4', 'k5']);
      expect(new Set(keys.map((r) => r.dateFrom)).size).toBe(1);
      expect(accounts.cursors.size).toBe(0);
      expectRequestsEqualReservations();
    });
  });

  describe('F4/F10: a quarantined row is skipped before mapping on every later fetch', () => {
    it('maps the bad row once and counts it once over two fetches', async () => {
      await knowAccount();
      bank.badRow = true;

      await run(6);
      await run(12);

      expect(accounts.newIgnoredTotal).toBe(1);
      expect([...accounts.ignored.values()]).toEqual([1]);
      expect(ingest.execute).toHaveBeenCalledTimes(2);
      expect(ingest.execute.mock.calls.map(([input]) => input.rawTransactions.length)).toEqual([
        1, 1,
      ]);
    });
  });
  describe('round 4: one sync per connection, attended discovery, balance and continuation', () => {
    const SCOPE = { householdId: HOUSEHOLD_ID };

    async function freshBalance(asOf: Date): Promise<void> {
      accounts.accounts = accounts.accounts.map((a) => ({
        ...a,
        balanceMinor: 100n,
        balanceAsOf: asOf,
      }));
    }

    it('F1/F2/F15: five concurrent first syncs of one connection make at most 4 requests per account', async () => {
      await knowAccount();
      clock = at(6);

      await Promise.all([1, 2, 3, 4, 5].map(() => processor.process(job())));

      expect(bank.requests.length).toBeLessThanOrEqual(4);
      expect(syncRunRepo.start).toHaveBeenCalledTimes(1);
      expectRequestsEqualReservations();
    });

    it('F1/F15: five concurrent attended discoveries list the connection once', async () => {
      clock = at(6);

      const results = await Promise.allSettled(
        [1, 2, 3, 4, 5].map(() =>
          processor.process(job({ trigger: 'manual', attended: true, psu: PSU })),
        ),
      );
      // The four that lost the lease are retried by BullMQ, not dropped.
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(4);

      expect(bank.count(`/sessions/${SESSION}`)).toBe(1);
      expect(bank.requests.length).toBeLessThanOrEqual(4);
      expectRequestsEqualReservations();
    });

    it('F1: a job that finds the lease taken ends without a request, a run or a failure', async () => {
      await knowAccount();
      leaseHeld = true;

      await expect(processor.process(job())).resolves.toBeUndefined();

      expect(bank.requests).toHaveLength(0);
      expect(syncRunRepo.start).not.toHaveBeenCalled();
      expect(leaseHeld).toBe(true);
    });

    it('F18: an attended job that finds the lease taken is retried, makes no request, and lists after the release', async () => {
      leaseHeld = true;
      const attended = job({ trigger: 'manual', attended: true, psu: PSU });

      await expect(processor.process(attended)).rejects.toThrow('attended sync retries');
      expect(bank.requests).toHaveLength(0);
      expect(syncRunRepo.start).not.toHaveBeenCalled();

      leaseHeld = false; // the running sync ended: BullMQ runs the job again
      await processor.process(attended);

      expect(bank.count(`/sessions/${SESSION}`)).toBe(1);
      expect(accounts.accounts).toHaveLength(1);
      expectRequestsEqualReservations();
    });

    it('F1: the lease is released when the sync fails', async () => {
      await knowAccount();
      bank.fetchFn.mockRejectedValueOnce(new Error('down'));

      await expect(processor.process(job())).rejects.toThrow();

      expect(leaseHeld).toBe(false);
    });

    it('F13/F15/F17: an unattended first sync with no known account makes no request and asks for an attended sync', async () => {
      await run(6);

      expect(bank.requests).toHaveLength(0);
      expect(ledger.entries).toHaveLength(0);
      expect(syncRunRepo.start).not.toHaveBeenCalled();
      expect(connectionRepo.setNeedsAttendedSync).toHaveBeenCalledExactlyOnceWith(
        CONNECTION_ID,
        true,
        SCOPE,
      );
    });

    it('F13/F17: an attended sync lists the accounts, stores them and clears the need', async () => {
      const consent = (await connectionRepo.findById(CONNECTION_ID, SCOPE))?.encryptedConsent;
      connectionRepo.findById.mockResolvedValue(
        makeBankConnection({
          id: CONNECTION_ID,
          householdId: HOUSEHOLD_ID,
          userId: UserId.of(testUuid('user-1')),
          encryptedConsent: consent,
          needsAttendedSync: true,
        }),
      );
      await run(6, { trigger: 'manual', attended: true, psu: PSU });

      expect(accounts.accounts).toHaveLength(1);
      expect(bank.count(`/sessions/${SESSION}`)).toBe(1);
      expect(connectionRepo.setNeedsAttendedSync).toHaveBeenCalledWith(CONNECTION_ID, false, SCOPE);
      expectRequestsEqualReservations();
    });

    it('F17: 4 slots in 24 h refresh a stale balance at least once and never pass 4 requests', async () => {
      await knowAccount();
      await freshBalance(at(6 - 21)); // 21 h old at the first slot

      for (const hour of [6, 12, 18, 23]) {
        await run(hour);
      }

      expect(bank.count('/balances')).toBeGreaterThanOrEqual(1);
      expect(bank.requests.length).toBeLessThanOrEqual(4);
      expect(accounts.accounts.map((a) => a.balanceAsOf)).toEqual([at(6)]);
      expectRequestsEqualReservations();
    });

    it('F17: a balance fetched less than 20 h ago is not requested again', async () => {
      await knowAccount();
      await freshBalance(at(0));

      await run(19);

      expect(bank.count('/balances')).toBe(0);
      expect(bank.count('/transactions')).toBe(1);
    });

    it('F12: a 6-page fetch under the quota resumes from the stored key and stores every page', async () => {
      await knowAccount();
      await freshBalance(at(5));
      bank.pages = 6;

      await run(6); // 4 pages, then the quota is spent
      const accountId = accounts.accounts[0]!.id;
      expect(await accounts.fetchCursor(accountId)).not.toBeNull();
      await run(31); // the first slot left the window: pages 5 and 6

      const keys = bank.requests
        .filter((r) => r.path.endsWith('/transactions'))
        .map((r) => r.continuationKey);
      expect(keys).toEqual([null, 'k1', 'k2', 'k3', 'k4', 'k5']);
      expect(ingest.execute).toHaveBeenCalledTimes(2);
      expect(await accounts.fetchCursor(accountId)).toBeNull();
    });

    it('F16: a fetch spanning more than 3 days keeps its start: the watermark is that start, the window never moves', async () => {
      await knowAccount();
      await freshBalance(at(5));
      bank.pages = 6;

      await run(6); // 4 pages
      syncRunRepo.lastSuccessfulAt.mockResolvedValue(at(70)); // a newer watermark must not move the open window
      await run(6 + 80); // 3.3 days later: pages 5 and 6

      const dateFroms = bank.requests
        .filter((r) => r.path.endsWith('/transactions'))
        .map((r) => r.dateFrom);
      expect(new Set(dateFroms).size).toBe(1);
      expect(syncRunRepo.finish).toHaveBeenLastCalledWith(expect.anything(), {
        ok: true,
        fetched: 2,
        watermarkAt: at(6),
      });
    });
  });
});
