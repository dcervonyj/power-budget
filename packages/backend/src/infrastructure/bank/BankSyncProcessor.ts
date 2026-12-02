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
    // Without the PSU headers the bank cannot see a present user, so the call is unattended.
    const requested = this.runOptions(job.data);
    const runOptions = { ...requested, attended: requested.attended && psu !== undefined };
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
    if (connection.expiresAt !== null && connection.expiresAt.getTime() <= this.now().getTime()) {
      // The consent lapsed by date: the owner must consent again, no provider call can succeed.
      await this.connectionRepo.markReconnectRequired(connection.id, scope);
      this.logger.warn(`Consent of connection ${connection.id} expired`);

      return;
    }

    const connector = this.connectorRegistry.resolve(connection.provider);
    // One reservation per account covers its whole access: balance and transactions of this sync.
    const knownAccounts = await this.bankAccountRepo.listByConnection(connectionId, scope);
    const reserved = await this.reserveAll(knownAccounts, connection, runOptions);
    if (reserved === null) {
      return;
    }

    // Read the watermark before start(): start() inserts this run, which must not shadow it.
    const sinceDt = since ? new Date(since) : await this.getDefaultSince(connectionId);
    const syncRunId = await this.syncRunRepo.start(connectionId, runOptions);
    let totalFetched = 0;
    let totalRejected = 0;
    let skipped = 0;

    try {
      const accounts = await this.listAccounts(connector, connection, psu ?? null, [
        ...reserved.values(),
      ]);

      await this.bankAccountRepo.upsertAll(accounts, connectionId, connection.userId, scope);

      const dbAccounts = await this.bankAccountRepo.listByConnection(connectionId, scope);
      await this.releaseUnlisted(reserved, accounts, dbAccounts);

      for (const rawAccount of accounts) {
        const dbAccount = dbAccounts.find((a) => a.externalId === rawAccount.externalId);
        if (dbAccount === undefined) {
          continue;
        }

        // An account first seen in this run has no reservation yet: reserve before its request.
        const call =
          reserved.get(dbAccount.id) ?? (await this.reserve(dbAccount.id, connection, runOptions));
        if (call === null) {
          skipped += 1;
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
        totalRejected += await this.quarantine(dbAccount.id, rejected, scope);

        await this.ingestUseCase.execute({
          accountId: dbAccount.id,
          rawTransactions: rawTxs,
          householdId,
          ownerUserId: connection.userId,
        });

        totalFetched += rawTxs.length;
      }

      if (skipped > 0) {
        // Not a success: the watermark must not move past data of the accounts that were skipped.
        await this.syncRunRepo.finish(syncRunId, {
          ok: false,
          fetched: totalFetched,
          error: `partial: ${skipped} account(s) skipped, no PSD2 quota`,
        });
      } else {
        await this.syncRunRepo.finish(syncRunId, { ok: true, fetched: totalFetched });
      }
      if (totalRejected > 0) {
        this.logger.warn(
          `Sync of connection ${connectionId}: ${totalRejected} new row(s) quarantined`,
        );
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

  /**
   * One reservation per account, by account id; null when any account has no quota left. Then
   * the reservations already made are released: no provider call follows, so they must not
   * count against the quota.
   */
  private async reserveAll(
    accounts: readonly BankAccount[],
    connection: BankConnection,
    options: SyncRunStartOptions,
  ): Promise<Map<BankAccountId, string> | null> {
    const calls = new Map<BankAccountId, string>();
    for (const account of accounts) {
      const call = await this.reserve(account.id, connection, options);
      if (call === null) {
        await this.fetchLedger.release([...calls.values()]);

        return null;
      }
      calls.set(account.id, call);
    }

    return calls;
  }

  /** Reservations of accounts the bank no longer lists were never called: give them back. */
  private async releaseUnlisted(
    reserved: Map<BankAccountId, string>,
    listed: readonly RawBankAccount[],
    dbAccounts: readonly BankAccount[],
  ): Promise<void> {
    const listedIds = new Set(
      dbAccounts.filter((a) => listed.some((l) => l.externalId === a.externalId)).map((a) => a.id),
    );
    const unused = [...reserved].filter(([accountId]) => !listedIds.has(accountId));
    await this.fetchLedger.release(unused.map(([, call]) => call));
    for (const [accountId] of unused) {
      reserved.delete(accountId);
    }
  }

  /** The ledger row id of an allowed access, or null when the PSD2 quota or a rate-limit cooldown forbids it. */
  private async reserve(
    accountId: BankAccountId,
    connection: BankConnection,
    options: SyncRunStartOptions,
  ): Promise<string | null> {
    const entry = {
      householdId: connection.householdId,
      accountId,
      connectionId: connection.id,
      at: this.now(),
      callKind: 'transactions' as const,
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
      this.logger.warn(`Unattended access of account ${accountId} skipped: ${reservation.reason}`);

      return null;
    }

    return reservation.id;
  }

  /** Stores the rejected rows by fingerprint; returns how many were new (a repeat only counts up). */
  private async quarantine(
    accountId: BankAccountId,
    rejected: readonly RejectedProviderRow[],
    scope: { householdId: HouseholdId },
  ): Promise<number> {
    const added = await this.bankAccountRepo.recordIgnoredRows(
      accountId,
      rejected,
      this.now(),
      scope,
    );
    for (const row of rejected) {
      this.logger.warn(`Account ${accountId}: row ${row.index} quarantined (${row.reason})`);
    }

    return added;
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
