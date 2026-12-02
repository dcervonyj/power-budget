import { randomUUID } from 'node:crypto';
import {
  RATE_LIMIT_COOLDOWN_MS,
  RATE_LIMITED_ERROR_CODE,
  UNATTENDED_FETCH_LIMIT,
  UNATTENDED_WINDOW_MS,
  type BankFetchLedgerRepository,
  type FetchLedgerEntry,
  type FetchReservation,
} from '../../domain/bank/fetch-ledger.js';

interface StoredEntry extends FetchLedgerEntry {
  readonly id: string;
}

/** The fetch ledger with the same decision rules as the Drizzle one, for tests without a database. */
export class InMemoryFetchLedger implements BankFetchLedgerRepository {
  entries: StoredEntry[] = [];

  async record(entry: FetchLedgerEntry): Promise<string> {
    const id = randomUUID();
    this.entries.push({ ...entry, id });

    return id;
  }

  async reserveUnattended(entry: FetchLedgerEntry): Promise<FetchReservation> {
    const unattended = this.entries.filter((e) => !e.attended && e.accountId === entry.accountId);
    const used = unattended.filter(
      (e) => e.at.getTime() >= entry.at.getTime() - UNATTENDED_WINDOW_MS,
    );
    if (used.length >= UNATTENDED_FETCH_LIMIT) {
      return { granted: false, reason: 'quota_exhausted' };
    }
    const cooling = unattended.some(
      (e) =>
        e.errorCode === RATE_LIMITED_ERROR_CODE &&
        e.at.getTime() >= entry.at.getTime() - RATE_LIMIT_COOLDOWN_MS,
    );
    if (cooling) {
      return { granted: false, reason: 'cooling_down' };
    }

    return { granted: true, id: await this.record(entry) };
  }

  async release(ids: readonly string[]): Promise<void> {
    this.entries = this.entries.filter((e) => !ids.includes(e.id));
  }

  async recordOutcome(
    id: string,
    httpStatus: number | null,
    errorCode: string | null,
  ): Promise<void> {
    this.entries = this.entries.map((e) => (e.id === id ? { ...e, httpStatus, errorCode } : e));
  }
}
