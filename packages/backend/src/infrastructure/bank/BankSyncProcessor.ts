import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { UnrecoverableError, type Job } from 'bullmq';
import type { BankAccountId, BankConnectionId, HouseholdId } from '@power-budget/core';
import type {
  BankConnectionRepository,
  BankAccountRepository,
  SyncRunRepository,
  SyncRunStartOptions,
  BankConnectorRegistry,
  BankConnector,
  RejectedProviderRow,
} from '../../domain/bank/ports.js';
import type {
  BankAccount,
  BankConnection,
  PsuContext,
  RawBankAccount,
  RawTransaction,
} from '../../domain/bank/entities.js';
import {
  RATE_LIMITED_ERROR_CODE,
  type BankFetchLedgerRepository,
  type FetchCallKind,
} from '../../domain/bank/fetch-ledger.js';
import type { IngestBankTransactionsUseCase } from '../../application/transactions/use-cases/IngestBankTransactionsUseCase.js';
import {
  BankConsentEndedError,
  BankRateLimitedError,
  isBankConnectorFailure,
} from '../../domain/bank/errors.js';
import { QUEUE_BANK_SYNC, WORKER_DRAIN_DELAY_SECONDS } from '../queue/queue.constants.js';
import { bullmqBackoffStrategy } from '../queue/retry-config.js';

export interface BankSyncJobPayload {
  readonly connectionId: BankConnectionId;
  readonly householdId: HouseholdId;
  /** Absent on jobs queued before BNK-003; they are treated as scheduled, unattended. */
  readonly trigger?: SyncRunStartOptions['trigger'];
  readonly attended?: boolean;
  readonly since?: string; // ISO date string
  /** Manual refresh only: the present user's context for the bank's PSU headers. */
  readonly psu?: PsuContext;
}

@Processor(QUEUE_BANK_SYNC, {
  concurrency: 2,
  drainDelay: WORKER_DRAIN_DELAY_SECONDS,
  settings: { backoffStrategy: bullmqBackoffStrategy },
})
export class BankSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(BankSyncProcessor.name);
  private legacyPayloadLogged = false;
  private static readonly RECONNECT_REMINDER_DAYS = 7;
  /** First sync of a connection looks this far back. */
  static readonly INITIAL_LOOKBACK_DAYS = 90;
  /**
   * Incremental syncs re-fetch this many days before the last successful run, so
   * transactions the bank booked late (pending to booked, value-date lag) are still
   * picked up; ingest is idempotent, so the overlap only costs a few duplicates to skip.
   */
  static readonly OVERLAP_DAYS = 3;

  constructor(
    private readonly connectionRepo: BankConnectionRepository,
    private readonly bankAccountRepo: BankAccountRepository,
    private readonly syncRunRepo: SyncRunRepository,
    private readonly connectorRegistry: BankConnectorRegistry,
    private readonly ingestUseCase: IngestBankTransactionsUseCase,
    private readonly fetchLedger: BankFetchLedgerRepository,
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
  }

  async process(job: Job<BankSyncJobPayload>): Promise<void> {
    const { connectionId, householdId, since, psu } = job.data;
    const runOptions = this.runOptions(job.data);
    const scope = { householdId };

    const connection = await this.connectionRepo.findById(connectionId, scope);
    // A job queued before a disconnect (or for a connection without consent) does nothing.
    if (
      connection === null ||
      connection.status !== 'active' ||
      connection.encryptedConsent === null
    ) {
      return;
    }

    // Unattended runs spend the PSD2 quota: decide per account, and write the decision, before any call.
    const knownAccounts = await this.bankAccountRepo.listByConnection(connectionId, scope);
    const balanceCalls = await this.reserveAll(knownAccounts, 'balances', connection, runOptions);
    if (balanceCalls === null) {
      return;
    }

    // Read the watermark before start(): start() inserts this run, which must not shadow it.
    const sinceDt = since ? new Date(since) : await this.getDefaultSince(connectionId);
    const syncRunId = await this.syncRunRepo.start(connectionId, runOptions);
    let totalFetched = 0;
    let totalRejected = 0;

    try {
      const connector = this.connectorRegistry.resolve(connection.provider);
      const accounts = await this.listAccounts(connector, connection, psu ?? null, balanceCalls);

      await this.bankAccountRepo.upsertAll(accounts, connectionId, connection.userId, scope);

      const dbAccounts = await this.bankAccountRepo.listByConnection(connectionId, scope);
      await this.recordNewAccounts(dbAccounts, knownAccounts, connection, runOptions);

      for (const rawAccount of accounts) {
        const dbAccount = dbAccounts.find((a) => a.externalId === rawAccount.externalId);
        if (dbAccount === undefined) {
          continue;
        }

        const call = await this.reserve(dbAccount.id, 'transactions', connection, runOptions);
        if (call === null) {
          continue;
        }
        const rejected: RejectedProviderRow[] = [];
        const rawTxs = await this.fetchAccount(connector, connection, {
          call,
          account: rawAccount.externalId,
          dateFrom: sinceDt,
          psu: psu ?? null,
          rejected,
        });
        totalRejected += rejected.length;
        this.logRejected(dbAccount.id, rejected);

        await this.ingestUseCase.execute({
          accountId: dbAccount.id,
          rawTransactions: rawTxs,
          householdId,
          ownerUserId: connection.userId,
        });

        totalFetched += rawTxs.length;
      }

      await this.syncRunRepo.finish(syncRunId, { ok: true, fetched: totalFetched });
      if (totalRejected > 0) {
        this.logger.warn(`Sync of connection ${connectionId}: ${totalRejected} row(s) quarantined`);
      }

      this.checkExpiryReminder(connection);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      await this.syncRunRepo.finish(syncRunId, { ok: false, fetched: 0, error: message });
      await this.handleFailure(err, connection, scope, message);
    }
  }

  private async handleFailure(
    err: unknown,
    connection: BankConnection,
    scope: { householdId: HouseholdId },
    message: string,
  ): Promise<never> {
    if (err instanceof BankConsentEndedError) {
      // The owner must consent again: retries cannot help, so the connection stops syncing.
      await this.connectionRepo.markReconnectRequired(connection.id, scope);
      this.logger.warn(`Consent of connection ${connection.id} ended (${err.reason})`);
      throw new UnrecoverableError(message);
    }
    if (err instanceof BankRateLimitedError) {
      // The ledger holds a cooldown: the next slot after it tries again, BullMQ must not.
      throw new UnrecoverableError(message);
    }
    if (isBankConnectorFailure(err) && err.code === 'provider_data') {
      // The provider data is wrong, so a retry fails the same way: stop BullMQ from retrying.
      throw new UnrecoverableError(message);
    }

    throw err;
  }

  private async listAccounts(
    connector: BankConnector,
    connection: BankConnection,
    psu: PsuContext | null,
    calls: readonly string[],
  ): Promise<RawBankAccount[]> {
    if (connection.encryptedConsent === null) {
      return [];
    }
    try {
      const accounts = await connector.listAccounts(
        connection.id,
        connection.encryptedConsent,
        psu,
      );
      await this.finishCalls(calls, null);

      return accounts;
    } catch (err: unknown) {
      await this.finishCalls(calls, err);
      throw err;
    }
  }

  private async fetchAccount(
    connector: BankConnector,
    connection: BankConnection,
    request: {
      readonly call: string;
      readonly account: string;
      readonly dateFrom: Date;
      readonly psu: PsuContext | null;
      readonly rejected: RejectedProviderRow[];
    },
  ): Promise<RawTransaction[]> {
    if (connection.encryptedConsent === null) {
      return [];
    }
    try {
      const rows = await connector.fetchTransactions({
        account: { externalId: request.account },
        consent: connection.encryptedConsent,
        dateFrom: request.dateFrom,
        strategy: 'default',
        psu: request.psu,
        onRejectedRow: (rejection) => request.rejected.push(rejection),
      });
      await this.finishCalls([request.call], null);

      return rows;
    } catch (err: unknown) {
      await this.finishCalls([request.call], err);
      throw err;
    }
  }

  private async finishCalls(calls: readonly string[], err: unknown): Promise<void> {
    const outcome = this.outcomeOf(err);
    for (const call of calls) {
      await this.fetchLedger.recordOutcome(call, outcome.httpStatus, outcome.errorCode);
    }
  }

  private outcomeOf(err: unknown): { httpStatus: number | null; errorCode: string | null } {
    if (err === null) {
      return { httpStatus: 200, errorCode: null };
    }
    if (err instanceof BankRateLimitedError) {
      return { httpStatus: 429, errorCode: RATE_LIMITED_ERROR_CODE };
    }
    if (isBankConnectorFailure(err)) {
      return { httpStatus: null, errorCode: err.code };
    }

    return { httpStatus: null, errorCode: 'error' };
  }

  /** One ledger row per account for a provider call; null when any account has no quota left. */
  private async reserveAll(
    accounts: readonly BankAccount[],
    callKind: FetchCallKind,
    connection: BankConnection,
    options: SyncRunStartOptions,
  ): Promise<string[] | null> {
    const calls: string[] = [];
    for (const account of accounts) {
      const call = await this.reserve(account.id, callKind, connection, options);
      if (call === null) {
        return null;
      }
      calls.push(call);
    }

    return calls;
  }

  /** The ledger row id of an allowed call, or null when the PSD2 quota or a rate-limit cooldown forbids it. */
  private async reserve(
    accountId: BankAccountId,
    callKind: FetchCallKind,
    connection: BankConnection,
    options: SyncRunStartOptions,
  ): Promise<string | null> {
    const entry = {
      householdId: connection.householdId,
      accountId,
      connectionId: connection.id,
      at: this.now(),
      callKind,
      attended: options.attended,
      httpStatus: null,
      errorCode: null,
      syncRunId: null,
    };
    if (options.attended) {
      return this.fetchLedger.record(entry);
    }
    const reservation = await this.fetchLedger.reserveUnattended(entry);
    if (!reservation.granted) {
      this.logger.warn(
        `Unattended ${callKind} of account ${accountId} skipped: ${reservation.reason}`,
      );

      return null;
    }

    return reservation.id;
  }

  /** Accounts first seen in this run were listed (with balances) before they could be reserved. */
  private async recordNewAccounts(
    current: readonly BankAccount[],
    known: readonly BankAccount[],
    connection: BankConnection,
    options: SyncRunStartOptions,
  ): Promise<void> {
    const knownIds = new Set(known.map((a) => a.id));
    for (const account of current) {
      if (!knownIds.has(account.id)) {
        await this.fetchLedger.record({
          householdId: connection.householdId,
          accountId: account.id,
          connectionId: connection.id,
          at: this.now(),
          callKind: 'balances',
          attended: options.attended,
          httpStatus: 200,
          errorCode: null,
          syncRunId: null,
        });
      }
    }
  }

  private logRejected(accountId: BankAccountId, rejected: readonly RejectedProviderRow[]): void {
    for (const row of rejected) {
      this.logger.warn(`Account ${accountId}: row ${row.index} quarantined (${row.reason})`);
    }
  }

  private runOptions(payload: BankSyncJobPayload): SyncRunStartOptions {
    if (payload.trigger !== undefined && payload.attended !== undefined) {
      return { trigger: payload.trigger, attended: payload.attended };
    }
    if (!this.legacyPayloadLogged) {
      this.legacyPayloadLogged = true;
      this.logger.warn('Sync job without trigger/attended (queued before BNK-003): scheduled');
    }

    return { trigger: 'scheduled', attended: false };
  }

  private async getDefaultSince(connectionId: BankConnectionId): Promise<Date> {
    const lastSuccess = await this.syncRunRepo.lastSuccessfulAt(connectionId);
    const dayMs = 24 * 3600 * 1000;
    if (lastSuccess !== null) {
      return new Date(lastSuccess.getTime() - BankSyncProcessor.OVERLAP_DAYS * dayMs);
    }

    return new Date(Date.now() - BankSyncProcessor.INITIAL_LOOKBACK_DAYS * dayMs);
  }

  private checkExpiryReminder(connection: { expiresAt: Date | null }): void {
    if (connection.expiresAt === null) {
      return;
    }
    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(
      sevenDaysFromNow.getDate() + BankSyncProcessor.RECONNECT_REMINDER_DAYS,
    );
    if (connection.expiresAt < sevenDaysFromNow) {
      // In production: enqueue reconnect-reminder notification via outbox
    }
  }
}
