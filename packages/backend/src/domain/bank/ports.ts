import type { BankAccountId, BankConnectionId, HouseholdId, UserId } from '@power-budget/core';
import type {
  Account,
  BankAccount,
  BankConnection,
  ManualAccount,
  NewManualAccount,
  BankCatalogEntry,
  BankProvider,
  CountryCode,
  BankId,
  EncryptedString,
  RawBankAccount,
  RawTransaction,
  RawBalance,
  BankAccountRef,
  BankFetchStrategy,
  BankConsentStatusReport,
  PsuContext,
  NewBankConnection,
  SyncRunId,
} from './entities.js';

export interface HouseholdScope {
  readonly householdId: HouseholdId;
}

/** The most important seam in the codebase. v2 per plan-banking.md §1.10. */
export interface BankConnector {
  readonly provider: BankProvider;
  listSupportedBanks(country: CountryCode): Promise<BankCatalogEntry[]>;
  initiateConsent(input: {
    /** The id the connection will be stored under; a provider may bind its callback state to it. */
    connectionId: BankConnectionId;
    userId: UserId;
    bankId: BankId;
    redirectUri: string;
    /** The app that starts the consent; a provider may carry it through its callback state. */
    client?: 'web' | 'mobile';
    historyDays: number;
  }): Promise<{ consentUrl: string; externalConsentRef: string }>;
  completeConsent(input: {
    externalConsentRef: string;
    callbackPayload: Record<string, string>;
    /** The bank the pending connection was started for; a connector may check the session against it. */
    bankId?: BankId;
  }): Promise<{ consentToken: EncryptedString; expiresAt: Date | null }>;
  /** `psu`: the present user's context when the call is attended (some banks require PSU headers). */
  listAccounts(
    connectionId: BankConnectionId,
    consent: EncryptedString,
    psu?: PsuContext | null,
    gate?: RequestGate,
  ): Promise<RawBankAccount[]>;
  /**
   * Booked, pending and cancelled transactions of one account. `psu` is the present user's
   * context for an attended fetch, null for an unattended one. Failures are the typed
   * `BankConnectorError` subclasses (errors.ts).
   */
  fetchTransactions(input: FetchTransactionsInput): Promise<RawTransaction[]>;
  fetchBalances(input: FetchBalancesInput): Promise<RawBalance[]>;
  getConsentStatus(consent: EncryptedString): Promise<BankConsentStatusReport>;
  refreshConsent(connectionId: BankConnectionId): Promise<{ consentUrl: string }>;
  disconnect(connectionId: BankConnectionId, consent: EncryptedString): Promise<void>;
}

/**
 * Asked before every provider request that touches one account (a balance call, each page of
 * transactions). False: the request must not be made (no quota); the connector skips it.
 */
/**
 * The gate argument for a request that is about the whole connection (a listing), not one
 * account: allowed for an attended run, or while the connection has no account yet (discovery).
 */
export const CONNECTION_WIDE_REQUEST = '*';

/** What a gated request is for: a balance is never fetched for an account that does not exist yet. */
export type RequestKind = 'listing' | 'balance' | 'transactions';

export type RequestGate = (accountExternalId: string, kind?: RequestKind) => Promise<boolean>;

export interface FetchTransactionsInput {
  readonly account: BankAccountRef;
  readonly consent: EncryptedString;
  readonly dateFrom: Date;
  readonly strategy: BankFetchStrategy;
  readonly psu: PsuContext | null;
  /**
   * A row the connector could not map is skipped, not thrown: the rest of the account still
   * syncs. The connector reports each skipped row here (allow-listed fields only).
   */
  readonly onRejectedRow?: (rejection: RejectedProviderRow) => void;
  readonly gate?: RequestGate;
  /** Continuation key of the page a previous, budget-limited fetch stopped before. */
  readonly resumeKey?: string;
  /**
   * Called when the fetch ends: the key to resume at when the gate stopped it before a page,
   * null when every page was fetched (nothing to resume).
   */
  readonly onResumeKey?: (key: string | null) => void;
  /** Fingerprints of rows already quarantined for this account: skipped before mapping. */
  readonly quarantined?: ReadonlySet<string>;
}

/** A provider row that failed mapping. No row content: `reason` is a fixed, PII-free message. */
/** Resume point of a transactions fetch: the page key, bound to the date window it was made for. */
export interface FetchCursor {
  readonly key: string;
  readonly dateFrom: string;
  /** When the fetch started (ISO datetime): the watermark moves here once its last page is stored. */
  readonly startedAt: string;
}

export interface RejectedProviderRow {
  readonly index: number;
  readonly reason: string;
  /** SHA-256 of the raw row: its identity across fetches, not reversible. */
  readonly fingerprint: string;
}

export interface FetchBalancesInput {
  readonly account: BankAccountRef;
  readonly consent: EncryptedString;
  readonly psu: PsuContext | null;
}

/**
 * The bank catalogue of a country, kept for a while so that listing banks does not spend
 * the provider's quota on every request (CLN-033, audit BE-BUGS-17).
 */
export interface BankCatalogCache {
  /** The entries stored for `country`, or null when there are none or they expired. */
  get(country: CountryCode): Promise<BankCatalogEntry[] | null>;
  set(
    country: CountryCode,
    entries: readonly BankCatalogEntry[],
    ttlSeconds: number,
  ): Promise<void>;
}

export interface BankConnectionRepository {
  /** Stores a new connection as `pending`: it waits for the consent callback (CLN-038). */
  create(conn: NewBankConnection): Promise<BankConnection>;
  findById(id: BankConnectionId, scope: HouseholdScope): Promise<BankConnection | null>;
  /** The user's `active` connection to the bank that holds a consent; `pending` ones never match. */
  findActiveByUserAndBank(
    userId: UserId,
    bankId: BankId,
    provider: BankProvider,
  ): Promise<BankConnection | null>;
  listByUser(userId: UserId): Promise<BankConnection[]>;
  /** Every `active` connection that holds a consent: what the scheduler syncs. */
  findActiveConnections(): Promise<BankConnection[]>;
  updateConsent(
    id: BankConnectionId,
    consent: EncryptedString,
    expiresAt: Date | null,
    scope: HouseholdScope,
  ): Promise<void>;
  markActive(id: BankConnectionId, scope: HouseholdScope): Promise<void>;
  /**
   * Atomically takes the pending connection's consent reference (clears it) when it still equals
   * `expectedRef`. True for exactly one caller: a state is consumed once, concurrent or later
   * callbacks of the same state get false.
   */
  consumeConsentRef(
    id: BankConnectionId,
    expectedRef: string,
    scope: HouseholdScope,
  ): Promise<boolean>;
  /** Marks the connection `disconnected` and drops the stored consent, so nothing can sync it. */
  markDisconnected(id: BankConnectionId, at: Date, scope: HouseholdScope): Promise<void>;
  /** The consent ended at the bank (expired, revoked, closed): nothing syncs until the owner consents again. */
  markReconnectRequired(id: BankConnectionId, scope: HouseholdScope): Promise<void>;
  /** A new consent attempt for an existing connection: the callback finds it by this reference. */
  setConsentRef(
    id: BankConnectionId,
    externalConsentRef: string,
    scope: HouseholdScope,
  ): Promise<void>;
  /**
   * Takes the connection's sync lease until `until`: false when another sync holds it. One sync
   * per connection at a time (BNK-006), so concurrent jobs cannot each spend the account quota.
   */
  tryAcquireSyncLock(id: BankConnectionId, until: Date, scope: HouseholdScope): Promise<boolean>;
  releaseSyncLock(id: BankConnectionId, scope: HouseholdScope): Promise<void>;
  setNeedsAttendedSync(id: BankConnectionId, needs: boolean, scope: HouseholdScope): Promise<void>;
}

export interface BankAccountRepository {
  /** Accounts synced from a connection belong to the connection's user (`ownerUserId`). */
  upsertAll(
    accounts: RawBankAccount[],
    connectionId: BankConnectionId,
    ownerUserId: UserId,
    scope: HouseholdScope,
  ): Promise<void>;
  listByConnection(connectionId: BankConnectionId, scope: HouseholdScope): Promise<BankAccount[]>;
  /** Stores a balance fetched at `at`; the account then counts as having a known balance. */
  saveBalance(
    accountId: BankAccountId,
    balanceMinor: bigint,
    at: Date,
    scope: HouseholdScope,
  ): Promise<void>;
  /** Where the account's last budget-limited fetch stopped, null when none is pending. */
  fetchCursor(accountId: BankAccountId, scope: HouseholdScope): Promise<FetchCursor | null>;
  saveFetchCursor(
    accountId: BankAccountId,
    cursor: FetchCursor | null,
    scope: HouseholdScope,
  ): Promise<void>;
  /** The fingerprints quarantined for the account (see `recordIgnoredRows`). */
  ignoredFingerprints(
    accountId: BankAccountId,
    scope: HouseholdScope,
  ): Promise<ReadonlySet<string>>;
  /**
   * Persists provider rows that failed mapping, by fingerprint (never the row): a repeat only
   * raises its counter. Returns how many fingerprints were new.
   */
  recordIgnoredRows(
    accountId: BankAccountId,
    rows: readonly RejectedProviderRow[],
    at: Date,
    scope: HouseholdScope,
  ): Promise<number>;
}

/** Every account kind (bank and manual), owner-filtered: accounts are private. */
export interface AccountRepository {
  listOwned(ownerUserId: UserId, scope: HouseholdScope): Promise<Account[]>;
  createManual(input: NewManualAccount, scope: HouseholdScope): Promise<ManualAccount>;
  /**
   * Marks or unmarks one of the owner's accounts as personal (ACC-001). Null when the account
   * is not the owner's (or not in the household): nothing is written. In the same transaction,
   * under the household notification lock, it drops the household's queued over-budget emails
   * (their amounts predate the change).
   */
  setPersonal(
    accountId: BankAccountId,
    ownerUserId: UserId,
    isPersonal: boolean,
    scope: HouseholdScope,
  ): Promise<Account | null>;
}

export interface SyncRunStartOptions {
  readonly trigger: 'scheduled' | 'manual' | 'live_signal' | 'reserve';
  readonly attended: boolean;
}

export interface SyncRunRepository {
  start(connectionId: BankConnectionId, options: SyncRunStartOptions): Promise<SyncRunId>;
  /**
   * `watermarkAt`: on success, the instant the next run resumes from (the start of the fetch it
   * completed); default the finish time.
   */
  finish(
    id: SyncRunId,
    result: { ok: boolean; fetched: number; error?: string; watermarkAt?: Date },
  ): Promise<void>;
  lastSuccessfulAt(connectionId: BankConnectionId): Promise<Date | null>;
}

/** Registry that resolves a BankConnector by provider. */
export interface BankConnectorRegistry {
  resolve(provider: BankProvider): BankConnector;
  listProviders(): BankProvider[];
}

export interface BankSyncQueuePort {
  /**
   * Enqueue one sync of a connection. Repeats do not stack: while a sync of the
   * connection is waiting or running, further enqueues are dropped. `scheduledAt`
   * (the cron slot) makes the job id deterministic, so the same slot is enqueued once.
   */
  enqueue(payload: {
    connectionId: BankConnectionId;
    householdId: HouseholdId;
    /** Recorded on the sync run; scheduled syncs are unattended, manual ones are user-initiated. */
    trigger: SyncRunStartOptions['trigger'];
    attended: boolean;
    /** The present user's context of a manual refresh, sent to the bank as PSU headers. */
    psu?: PsuContext;
    since?: Date;
    scheduledAt?: Date;
  }): Promise<{ jobId: string }>;
}
