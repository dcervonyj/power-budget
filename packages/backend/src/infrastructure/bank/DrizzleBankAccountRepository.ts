import { BankAccountId } from '@power-budget/core';
import { Inject } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BankConnectionId, UserId } from '@power-budget/core';
import type { BankAccount, RawBankAccount } from '../../domain/bank/entities.js';
import type {
  BankAccountRepository,
  FetchCursor,
  HouseholdScope,
  RejectedProviderRow,
} from '../../domain/bank/ports.js';
import { uuidv7 } from 'uuidv7';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleBankAccountRepository implements BankAccountRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  /**
   * An account with an `identificationHash` is the same account across consents, so it is keyed
   * by `(household_id, identification_hash)`: a new session updates its uid and connection and keeps
   * its id. It is rewritten only for the owner who first connected it, never moved to another
   * member's connection. Accounts without a hash (legacy connectors) keep the
   * `(connection, external id)` identity.
   */
  async upsertAll(
    accounts: RawBankAccount[],
    connectionId: BankConnectionId,
    ownerUserId: UserId,
    scope: HouseholdScope,
  ): Promise<void> {
    const hashed = accounts.filter((a) => this.hashOf(a) !== null);
    const legacy = accounts.filter((a) => this.hashOf(a) === null);
    if (hashed.length > 0) {
      await this.upsertHashed(hashed, connectionId, ownerUserId, scope);
    }
    for (const account of legacy) {
      await this.upsertLegacy(account, connectionId, ownerUserId, scope);
    }
  }

  async saveBalance(
    accountId: BankAccountId,
    balanceMinor: bigint,
    at: Date,
    scope: HouseholdScope,
  ): Promise<void> {
    await this.db
      .update(schema.bankAccounts)
      .set({ balanceMinor, balanceAsOf: at })
      .where(
        and(
          eq(schema.bankAccounts.id, accountId),
          eq(schema.bankAccounts.householdId, scope.householdId),
        ),
      );
  }

  async fetchCursor(accountId: BankAccountId, scope: HouseholdScope): Promise<FetchCursor | null> {
    const [account] = await this.db
      .select({ cursor: schema.bankAccounts.fetchCursor })
      .from(schema.bankAccounts)
      .where(
        and(
          eq(schema.bankAccounts.id, accountId),
          eq(schema.bankAccounts.householdId, scope.householdId),
        ),
      );

    return account?.cursor ?? null;
  }

  async saveFetchCursor(
    accountId: BankAccountId,
    cursor: FetchCursor | null,
    scope: HouseholdScope,
  ): Promise<void> {
    await this.db
      .update(schema.bankAccounts)
      .set({ fetchCursor: cursor })
      .where(
        and(
          eq(schema.bankAccounts.id, accountId),
          eq(schema.bankAccounts.householdId, scope.householdId),
        ),
      );
  }

  async ignoredFingerprints(
    accountId: BankAccountId,
    scope: HouseholdScope,
  ): Promise<ReadonlySet<string>> {
    const [account] = await this.db
      .select({ ignoredRows: schema.bankAccounts.ignoredRows })
      .from(schema.bankAccounts)
      .where(
        and(
          eq(schema.bankAccounts.id, accountId),
          eq(schema.bankAccounts.householdId, scope.householdId),
        ),
      );

    return new Set(Object.keys(account?.ignoredRows ?? {}));
  }

  async recordIgnoredRows(
    accountId: BankAccountId,
    rows: readonly RejectedProviderRow[],
    at: Date,
    scope: HouseholdScope,
  ): Promise<number> {
    if (rows.length === 0) {
      return 0;
    }

    return this.db.transaction(async (tx) => {
      const [account] = await tx
        .select({ ignoredRows: schema.bankAccounts.ignoredRows })
        .from(schema.bankAccounts)
        .where(
          and(
            eq(schema.bankAccounts.id, accountId),
            eq(schema.bankAccounts.householdId, scope.householdId),
          ),
        )
        .for('update');
      if (account === undefined) {
        return 0;
      }
      const stored = { ...account.ignoredRows };
      let added = 0;
      for (const row of rows) {
        const seen = stored[row.fingerprint];
        if (seen === undefined) {
          added += 1;
        }
        stored[row.fingerprint] = {
          reason: row.reason,
          firstSeenAt: seen?.firstSeenAt ?? at.toISOString(),
          lastSeenAt: at.toISOString(),
          count: (seen?.count ?? 0) + 1,
        };
      }
      await tx
        .update(schema.bankAccounts)
        .set({ ignoredRows: stored })
        .where(eq(schema.bankAccounts.id, accountId));

      return added;
    });
  }

  async listByConnection(
    connectionId: BankConnectionId,
    scope: HouseholdScope,
  ): Promise<BankAccount[]> {
    const rows = await this.db
      .select()
      .from(schema.bankAccounts)
      .where(
        and(
          eq(schema.bankAccounts.connectionId, connectionId),
          eq(schema.bankAccounts.householdId, scope.householdId),
        ),
      );

    return rows.flatMap((r) => this.toBankAccount(r));
  }

  private async upsertHashed(
    accounts: RawBankAccount[],
    connectionId: BankConnectionId,
    ownerUserId: UserId,
    scope: HouseholdScope,
  ): Promise<void> {
    // A row without a balance (not fetched this sync) must not overwrite the stored balance.
    const withBalance = accounts.filter((a) => a.balanceMinor !== null);
    const withoutBalance = accounts.filter((a) => a.balanceMinor === null);
    await this.upsertHashedRows(withBalance, connectionId, ownerUserId, scope, true);
    await this.upsertHashedRows(withoutBalance, connectionId, ownerUserId, scope, false);
  }

  private async upsertHashedRows(
    accounts: RawBankAccount[],
    connectionId: BankConnectionId,
    ownerUserId: UserId,
    scope: HouseholdScope,
    updateBalance: boolean,
  ): Promise<void> {
    if (accounts.length === 0) {
      return;
    }
    await this.db
      .insert(schema.bankAccounts)
      .values(accounts.map((a) => this.toRow(a, connectionId, ownerUserId, scope)))
      .onConflictDoUpdate({
        target: [schema.bankAccounts.householdId, schema.bankAccounts.identificationHash],
        set: {
          connectionId,
          externalId: sql`excluded.external_id`,
          providerAccountUid: sql`excluded.provider_account_uid`,
          name: sql`excluded.name`,
          iban: sql`excluded.iban`,
          ...(updateBalance
            ? {
                balanceMinor: sql`excluded.balance_minor`,
                balanceAsOf: sql`excluded.balance_as_of`,
              }
            : {}),
          lastSyncedAt: new Date(),
        },
        setWhere: eq(schema.bankAccounts.ownerUserId, ownerUserId),
      });
  }

  private async upsertLegacy(
    account: RawBankAccount,
    connectionId: BankConnectionId,
    ownerUserId: UserId,
    scope: HouseholdScope,
  ): Promise<void> {
    // Atomic against the partial unique index on (connection_id, external_id) for legacy rows.
    await this.db
      .insert(schema.bankAccounts)
      .values(this.toRow(account, connectionId, ownerUserId, scope))
      .onConflictDoUpdate({
        target: [schema.bankAccounts.connectionId, schema.bankAccounts.externalId],
        targetWhere: isNull(schema.bankAccounts.identificationHash),
        set: {
          name: account.name,
          iban: account.iban,
          balanceMinor: account.balanceMinor ?? sql`${schema.bankAccounts.balanceMinor}`,
          balanceAsOf:
            account.balanceMinor === null ? sql`${schema.bankAccounts.balanceAsOf}` : new Date(),
          lastSyncedAt: new Date(),
        },
      });
  }

  private toRow(
    a: RawBankAccount,
    connectionId: BankConnectionId,
    ownerUserId: UserId,
    scope: HouseholdScope,
  ): typeof schema.bankAccounts.$inferInsert {
    const hash = this.hashOf(a);

    return {
      id: BankAccountId.of(uuidv7()),
      householdId: scope.householdId,
      kind: 'bank',
      ownerUserId,
      connectionId,
      externalId: a.externalId,
      name: a.name,
      iban: a.iban,
      currency: a.currency,
      balanceMinor: a.balanceMinor,
      balanceAsOf: a.balanceMinor === null ? null : new Date(),
      identificationHash: hash,
      providerAccountUid: hash === null ? null : a.externalId,
    };
  }

  private hashOf(a: RawBankAccount): string | null {
    return a.identificationHash ?? null;
  }

  /** Rows of a connection are `bank` rows; the kind check guarantees both keys are set. */
  private toBankAccount(r: schema.SelectBankAccount): BankAccount[] {
    if (r.connectionId === null || r.externalId === null) {
      return [];
    }

    return [
      {
        id: r.id,
        householdId: r.householdId,
        connectionId: r.connectionId,
        externalId: r.externalId,
        name: r.name,
        iban: r.iban,
        currency: r.currency,
        balanceMinor: r.balanceMinor,
        balanceAsOf: r.balanceAsOf,
        lastSyncedAt: r.lastSyncedAt,
        createdAt: r.createdAt,
      },
    ];
  }
}
