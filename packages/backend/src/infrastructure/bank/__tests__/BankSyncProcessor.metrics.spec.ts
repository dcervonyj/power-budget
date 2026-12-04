import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { BankConnectionId, EncryptedString, HouseholdId, SyncRunId } from '@power-budget/core';
import type {
  BankAccountRepository,
  BankConnectionRepository,
  BankConnector,
  BankConnectorRegistry,
  SyncRunRepository,
} from '../../../domain/bank/ports.js';
import type { IngestBankTransactionsUseCase } from '../../../application/transactions/use-cases/IngestBankTransactionsUseCase.js';
import { makeBankSyncJob } from '../../../test/doubles/bankSyncJob.js';
import { InMemoryFetchLedger } from '../../../test/doubles/InMemoryFetchLedger.js';
import { RecordingOpsMetrics } from '../../../test/doubles/RecordingOpsMetrics.js';
import { makeBankConnection } from '../../../test/doubles/transactions.js';
import { BankSyncProcessor } from '../BankSyncProcessor.js';

const CONNECTION_ID = BankConnectionId.of('01900000-78db-7ecf-8203-561e43789f28');
const HOUSEHOLD_ID = HouseholdId.of('01900000-b56d-7643-8d0f-31b1680a84b6');
const NOW = new Date('2026-11-10T10:00:00.000Z');

/** OPS-001: the sync-run and retry counters move on the processor's real paths. */
describe('BankSyncProcessor counters', () => {
  let connectionRepo: ReturnType<typeof createMock<BankConnectionRepository>>;
  let connector: ReturnType<typeof createMock<BankConnector>>;
  let metrics: RecordingOpsMetrics;
  let processor: BankSyncProcessor;

  beforeEach(() => {
    connectionRepo = createMock<BankConnectionRepository>();
    connector = createMock<BankConnector>();
    metrics = new RecordingOpsMetrics();
    const bankAccountRepo = createMock<BankAccountRepository>();
    const syncRunRepo = createMock<SyncRunRepository>();
    const connectorRegistry = createMock<BankConnectorRegistry>();
    syncRunRepo.start.mockResolvedValue(SyncRunId.of('01900000-bc3f-7172-888b-8556e34db1e3'));
    syncRunRepo.lastSuccessfulAt.mockResolvedValue(null);
    syncRunRepo.finish.mockResolvedValue(undefined);
    connectorRegistry.resolve.mockReturnValue(connector);
    connector.listAccounts.mockResolvedValue([]);
    bankAccountRepo.upsertAll.mockResolvedValue(undefined);
    bankAccountRepo.ignoredFingerprints.mockResolvedValue(new Set());
    bankAccountRepo.listByConnection.mockResolvedValue([]);
    processor = new BankSyncProcessor(
      connectionRepo,
      bankAccountRepo,
      syncRunRepo,
      connectorRegistry,
      createMock<IngestBankTransactionsUseCase>(),
      new InMemoryFetchLedger(),
      () => NOW,
      metrics,
    );
  });

  function connectionOf(provider: 'enable_banking' | 'gocardless') {
    return makeBankConnection({
      id: CONNECTION_ID,
      householdId: HOUSEHOLD_ID,
      provider,
      externalConsentRef: 'ref-1',
      encryptedConsent: EncryptedString.of('enc-token'),
    });
  }

  function job(attemptsMade = 0) {
    const queued = makeBankSyncJob({
      connectionId: CONNECTION_ID,
      householdId: HOUSEHOLD_ID,
      trigger: 'manual',
      attended: true,
      psu: { ipAddress: '203.0.113.7', userAgent: 'agent', acceptLanguage: 'pl' },
    });
    queued.attemptsMade = attemptsMade;

    return queued;
  }

  it('counts a finished sync as ok for its provider, and no retry on the first attempt', async () => {
    connectionRepo.findById.mockResolvedValue(connectionOf('enable_banking'));

    await processor.process(job());

    expect(metrics.increments).toEqual(['sync_runs.enable_banking.ok']);
  });

  it('counts a sync the provider failed as failed for its provider', async () => {
    connectionRepo.findById.mockResolvedValue(connectionOf('gocardless'));
    connector.listAccounts.mockRejectedValue(new Error('Provider API error'));

    await expect(processor.process(job())).rejects.toThrow('Provider API error');

    expect(metrics.increments).toEqual(['sync_runs.gocardless.failed']);
  });

  it('counts a retry when BullMQ runs the job again', async () => {
    connectionRepo.findById.mockResolvedValue(connectionOf('enable_banking'));

    await processor.process(job(1));

    expect(metrics.increments).toEqual(['job_retries.bank-sync', 'sync_runs.enable_banking.ok']);
  });

  it('counts no sync run when the connection is gone', async () => {
    connectionRepo.findById.mockResolvedValue(null);

    await processor.process(job());

    expect(metrics.increments).toEqual([]);
  });
});
