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
  RequestGate,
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
import { validPsu } from '../../domain/bank/psu.js';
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
    const { connectionId, householdId, since } = job.data;
    // Without complete PSU headers the bank cannot see a present user, so the call is unattended.
    const psu = validPsu(job.data.psu);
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
    const knownAccounts = await this.bankAccountRepo.listByConnection(connectionId, scope);

    // Read the watermark before start(): start() inserts this run, which must not shadow it.
    const sinceDt = since ? new Date(since) : await this.getDefaultSince(connectionId);
    const syncRunId = await this.syncRunRepo.start(connectionId, runOptions);
    let totalFetched = 0;
    let totalRejected = 0;
    let skipped = 0;

    try {
      // Every provider request is reserved on its own, just before it is made (F8/F9). An
      // unattended sync fetches no balance: its quota is for the transactions (4 per day).
      const balanceCalls: string[] = [];
      const accounts = await this.listAccounts(connector, connection, psu ?? null, {
        gate: (externalId) =>
          this.balanceGate(externalId, knownAccounts, connection, runOptions, balanceCalls),
        calls: balanceCalls,
      });

      await this.bankAccountRepo.upsertAll(accounts, connectionId, connection.userId, scope);

      const dbAccounts = await this.bankAccountRepo.listByConnection(connectionId, scope);
      for (const rawAccount of accounts) {
        const dbAccount = dbAccounts.find((a) => a.externalId === rawAccount.externalId);
        if (dbAccount === undefined) {
          continue;
        }

        const fetched = await this.syncAccount(connector, connection, dbAccount, {
          externalId: rawAccount.externalId,
          dateFrom: sinceDt,
          psu: psu ?? null,
          options: runOptions,
          scope,
        });
        totalFetched += fetched.rows;
        totalRejected += fetched.newRejected;
        if (fetched.incomplete) {
          skipped += 1;
        }
      }

      if (skipped > 0) {
        // Not a success: the watermark must not move past data of the accounts that were skipped.
        await this.syncRunRepo.finish(syncRunId, {
          ok: false,
          fetched: totalFetched,
          error: `partial: ${skipped} account(s) incomplete, no PSD2 quota`,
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
    request: { readonly gate: RequestGate; readonly calls: readonly string[] },
  ): Promise<RawBankAccount[]> {
    if (connection.encryptedConsent === null) {
      return [];
    }
    try {
      const accounts = await connector.listAccounts(
        connection.id,
        connection.encryptedConsent,
        psu,
        request.gate,
      );
      await this.finishCalls(request.calls, null);

      return accounts;
    } catch (err: unknown) {
      await this.finishCalls(request.calls, err);
      throw err;
    }
  }

  /** Reserves the balance request of one account: attended runs only, known accounts only. */
  private async balanceGate(
    externalId: string,
    known: readonly BankAccount[],
    connection: BankConnection,
    options: SyncRunStartOptions,
    calls: string[],
  ): Promise<boolean> {
    const account = known.find((a) => a.externalId === externalId);
    if (account === undefined || !options.attended) {
      return false;
    }
    const call = await this.reserve(account.id, connection, options);
    if (call === null) {
      return false;
    }
    calls.push(call);

    return true;
  }

  private async syncAccount(
    connector: BankConnector,
    connection: BankConnection,
    dbAccount: BankAccount,
    request: {
      readonly externalId: string;
      readonly dateFrom: Date;
      readonly psu: PsuContext | null;
      readonly options: SyncRunStartOptions;
      readonly scope: { householdId: HouseholdId };
    },
  ): Promise<{ rows: number; newRejected: number; incomplete: boolean }> {
    if (connection.encryptedConsent === null) {
      return { rows: 0, newRejected: 0, incomplete: false };
    }
    const calls: string[] = [];
    const denial = { denied: false };
    const rejected: RejectedProviderRow[] = [];
    const quarantined = await this.bankAccountRepo.ignoredFingerprints(dbAccount.id, request.scope);
    let rows: RawTransaction[];
    try {
      rows = await connector.fetchTransactions({
        account: { externalId: request.externalId },
        consent: connection.encryptedConsent,
        dateFrom: request.dateFrom,
        strategy: 'default',
        psu: request.psu,
        onRejectedRow: (rejection) => rejected.push(rejection),
        quarantined,
        gate: () => this.pageGate(dbAccount.id, connection, request.options, calls, denial),
      });
    } catch (err: unknown) {
      await this.finishCalls(calls, err);
      throw err;
    }
    await this.finishCalls(calls, null);
    if (calls.length === 0) {
      return { rows: 0, newRejected: 0, incomplete: true };
    }
    const newRejected = await this.quarantine(dbAccount.id, rejected, request.scope);
    await this.ingestUseCase.execute({
      accountId: dbAccount.id,
      rawTransactions: rows,
      householdId: connection.householdId,
      ownerUserId: connection.userId,
    });

    return { rows: rows.length, newRejected, incomplete: denial.denied };
  }

  /** Reserves one page request of an account; a refusal is remembered so the run ends partial. */
  private async pageGate(
    accountId: BankAccountId,
    connection: BankConnection,
    options: SyncRunStartOptions,
    calls: string[],
    denial: { denied: boolean },
  ): Promise<boolean> {
    const call = await this.reserve(accountId, connection, options);
    if (call === null) {
      denial.denied = true;

      return false;
    }
    calls.push(call);

    return true;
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
