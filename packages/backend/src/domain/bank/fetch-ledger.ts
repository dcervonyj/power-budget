import type { BankAccountId, BankConnectionId, HouseholdId, SyncRunId } from './entities.js';

export type FetchCallKind = 'transactions' | 'balances' | 'details';

export interface FetchLedgerEntry {
  readonly householdId: HouseholdId;
  readonly accountId: BankAccountId;
  readonly connectionId: BankConnectionId;
  readonly at: Date;
  readonly callKind: FetchCallKind;
  readonly attended: boolean;
  readonly httpStatus: number | null;
  readonly errorCode: string | null;
  readonly syncRunId: SyncRunId | null;
}

/** PSD2: an account may be read at most this many times per rolling 24 h without the user present. */
export const UNATTENDED_FETCH_LIMIT = 4;
export const UNATTENDED_WINDOW_MS = 24 * 3600 * 1000;
/** Enable Banking advises waiting 6 h after `ASPSP_RATE_LIMIT_EXCEEDED`. */
export const RATE_LIMIT_COOLDOWN_MS = 6 * 3600 * 1000;
export const RATE_LIMITED_ERROR_CODE = 'rate_limited';

export type FetchReservation =
  | { readonly granted: true; readonly id: string }
  | { readonly granted: false; readonly reason: 'quota_exhausted' | 'cooling_down' };

/** Append-only record of provider calls, the input of the rate-limit budget (plan-banking 1.8). */
export interface BankFetchLedgerRepository {
  /** Records an attended call (user present): counted separately, never limited here. */
  record(entry: FetchLedgerEntry): Promise<string>;
  /**
   * Decides and records one unattended account access in a single transaction (serialised per
   * account): granted only while fewer than `UNATTENDED_FETCH_LIMIT` unattended rows, of any call
   * kind, lie in the 24 h before `entry.at` and no rate-limit answer lies in the last 6 h.
   * The row is written before the call, so a failed call and its retries count too.
   */
  reserveUnattended(entry: FetchLedgerEntry): Promise<FetchReservation>;
  /** Deletes reservations whose provider call never happened, so they do not eat the quota. */
  release(ids: readonly string[]): Promise<void>;
  /** Sets how a reserved or recorded call ended. */
  recordOutcome(id: string, httpStatus: number | null, errorCode: string | null): Promise<void>;
}

export interface AccountIdentity {
  readonly identificationHash: string;
  readonly providerAccountUid: string | null;
}

/** The stable, per-household identity of a bank account (plan-banking 1.10). */
export interface BankAccountIdentityRepository {
  setIdentity(
    accountId: BankAccountId,
    identity: AccountIdentity,
    householdId: HouseholdId,
  ): Promise<void>;
  findByIdentificationHash(
    identificationHash: string,
    householdId: HouseholdId,
  ): Promise<BankAccountId | null>;
}
