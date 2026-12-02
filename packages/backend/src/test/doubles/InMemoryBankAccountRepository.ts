import { BankAccountId } from '@power-budget/core';
import type { BankConnectionId, UserId } from '@power-budget/core';
import type { BankAccount, RawBankAccount } from '../../domain/bank/entities.js';
import type {
  BankAccountRepository,
  FetchCursor,
  HouseholdScope,
  RejectedProviderRow,
} from '../../domain/bank/ports.js';
import { uuidv7 } from 'uuidv7';

/** The bank account store of one household, for processor tests that need real state. */
export class InMemoryBankAccountRepository implements BankAccountRepository {
  accounts: BankAccount[] = [];
  readonly cursors = new Map<string, FetchCursor>();
  readonly ignored = new Map<string, number>();
  newIgnoredTotal = 0;

  async upsertAll(
    raws: RawBankAccount[],
    connectionId: BankConnectionId,
    _ownerUserId: UserId,
    scope: HouseholdScope,
  ): Promise<void> {
    for (const raw of raws) {
      const existing = this.accounts.find((a) => a.externalId === raw.externalId);
      if (existing !== undefined) {
        // A balance the listing did not fetch (null) never overwrites a known one.
        this.accounts = this.accounts.map((a) =>
          a === existing ? { ...a, balanceMinor: raw.balanceMinor ?? a.balanceMinor } : a,
        );
        continue;
      }
      this.accounts.push({
        // A fresh id, not a hash of provider data: hashing bank data with sha1 trips CodeQL
        // js/weak-cryptographic-algorithm, and specs read the id back from `accounts`.
        id: BankAccountId.of(uuidv7()),
        householdId: scope.householdId,
        connectionId,
        externalId: raw.externalId,
        name: raw.name,
        iban: raw.iban,
        currency: raw.currency,
        balanceMinor: raw.balanceMinor,
        balanceAsOf: null,
        lastSyncedAt: null,
        createdAt: new Date('2026-10-05T10:00:00.000Z'),
      });
    }
  }

  async listByConnection(): Promise<BankAccount[]> {
    return [...this.accounts];
  }

  async saveBalance(accountId: BankAccountId, balanceMinor: bigint, at: Date): Promise<void> {
    this.accounts = this.accounts.map((a) =>
      a.id === accountId ? { ...a, balanceMinor, balanceAsOf: at } : a,
    );
  }

  async fetchCursor(accountId: BankAccountId): Promise<FetchCursor | null> {
    return this.cursors.get(accountId) ?? null;
  }

  async saveFetchCursor(accountId: BankAccountId, cursor: FetchCursor | null): Promise<void> {
    if (cursor === null) {
      this.cursors.delete(accountId);
    } else {
      this.cursors.set(accountId, cursor);
    }
  }

  async ignoredFingerprints(accountId: BankAccountId): Promise<ReadonlySet<string>> {
    return new Set(
      [...this.ignored.keys()]
        .filter((k) => k.startsWith(`${accountId}:`))
        .map((k) => k.slice(accountId.length + 1)),
    );
  }

  async recordIgnoredRows(
    accountId: BankAccountId,
    rows: readonly RejectedProviderRow[],
  ): Promise<number> {
    let added = 0;
    for (const row of rows) {
      const key = `${accountId}:${row.fingerprint}`;
      if (!this.ignored.has(key)) {
        added += 1;
      }
      this.ignored.set(key, (this.ignored.get(key) ?? 0) + 1);
    }
    this.newIgnoredTotal += added;

    return added;
  }
}
