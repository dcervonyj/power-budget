import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BankAccountId, HouseholdId, UserId } from '@power-budget/core';
import type { Account, ManualAccount, NewManualAccount } from '../../domain/bank/entities.js';
import type { AccountRepository, HouseholdScope } from '../../domain/bank/ports.js';
import {
  HOUSEHOLD_NOTIFY_LOCK,
  HouseholdLockLostError,
  type HouseholdNotifyLock,
  type LockFence,
} from '../database/HouseholdNotifyLock.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import { currencyOf, insertedRow } from '../database/row-values.js';
import * as schema from '../../../drizzle/schema.js';

/** Bank and manual accounts, always filtered to their owner (accounts are private). */
@Injectable()
export class DrizzleAccountRepository implements AccountRepository {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>,
    @Inject(HOUSEHOLD_NOTIFY_LOCK) private readonly lock: HouseholdNotifyLock,
  ) {}

  async listOwned(ownerUserId: UserId, scope: HouseholdScope): Promise<Account[]> {
    const rows = await this.db
      .select()
      .from(schema.bankAccounts)
      .where(
        and(
          eq(schema.bankAccounts.householdId, scope.householdId),
          eq(schema.bankAccounts.ownerUserId, ownerUserId),
        ),
      )
      .orderBy(asc(schema.bankAccounts.createdAt), asc(schema.bankAccounts.id));

    return rows.map((row) => this.toAccount(row));
  }

  async createManual(input: NewManualAccount, scope: HouseholdScope): Promise<ManualAccount> {
    const rows = await this.db
      .insert(schema.bankAccounts)
      .values({
        id: input.id,
        householdId: scope.householdId,
        kind: 'manual',
        ownerUserId: input.ownerUserId,
        connectionId: null,
        externalId: null,
        name: input.name,
        currency: input.currency,
      })
      .returning();

    return this.toManualAccount(insertedRow(rows, 'manual account'));
  }

  async setPersonal(
    accountId: BankAccountId,
    ownerUserId: UserId,
    isPersonal: boolean,
    scope: HouseholdScope,
  ): Promise<Account | null> {
    // One transaction under the household notification lock: the flag and the dropped emails
    // (their amounts predate the change) commit together or not at all.
    return this.lockHousehold(scope.householdId, (fence) =>
      this.db.transaction(async (tx) => {
        // The row lock is what orders this commit against an evaluation's or a send's FOR SHARE
        // read (the advisory lock may be lost at any time, see HouseholdNotifyLock).
        // The bump is the fence for stale inserts: an over-budget row stamped with an older
        // version is never sent (see DrizzleNotificationRepository.claimForDispatch).
        await tx
          .update(schema.households)
          .set({ privacyVersion: sql`${schema.households.privacyVersion} + 1` })
          .where(eq(schema.households.id, scope.householdId));
        const rows = await tx
          .update(schema.bankAccounts)
          .set({ isPersonal })
          .where(
            and(
              eq(schema.bankAccounts.id, accountId),
              eq(schema.bankAccounts.householdId, scope.householdId),
              eq(schema.bankAccounts.ownerUserId, ownerUserId),
            ),
          )
          .returning();
        const row = rows[0];
        if (row === undefined) {
          return null;
        }
        await tx
          .delete(schema.notificationsOutbox)
          .where(
            and(
              eq(schema.notificationsOutbox.householdId, scope.householdId),
              inArray(schema.notificationsOutbox.kind, ['over_budget_warning', 'over_budget']),
              isNull(schema.notificationsOutbox.sentAt),
              isNull(schema.notificationsOutbox.failedAt),
            ),
          );

        // Fence, last statement before the commit: roll the toggle back if the advisory lock was
        // lost during the writes. A loss after this point cannot let a stale decision through,
        // because the row lock above is held until the commit.
        await this.assertFenceHeld(tx, fence);

        return this.toAccount(row);
      }),
    );
  }

  protected lockHousehold<T>(
    householdId: HouseholdId,
    work: (fence: LockFence | null) => Promise<T>,
  ): Promise<T> {
    return this.lock.run(householdId, (_assertHeld, fence) => work(fence));
  }

  protected async assertFenceHeld(
    tx: Pick<NodePgDatabase<typeof schema>, 'execute'>,
    fence: LockFence | null,
  ): Promise<void> {
    if (fence === null) {
      return;
    }
    const held = await tx.execute(sql`
      select 1 as held from pg_locks
      where locktype = 'advisory' and granted and objsubid = 1 and pid = ${fence.pid}
        and ((classid::bigint << 32) | objid::bigint) = hashtext(${fence.key})::bigint`);
    if (held.rows.length === 0) {
      throw new HouseholdLockLostError();
    }
  }

  private toAccount(row: schema.SelectBankAccount): Account {
    if (row.kind === 'bank' && row.connectionId !== null) {
      return {
        ...this.toManualAccount(row),
        kind: 'bank',
        connectionId: row.connectionId,
        balance:
          row.balanceMinor === null
            ? null
            : { amountMinor: row.balanceMinor, currency: currencyOf(row.currency) },
        lastSyncedAt: row.lastSyncedAt,
      };
    }

    return this.toManualAccount(row);
  }

  private toManualAccount(row: schema.SelectBankAccount): ManualAccount {
    return {
      id: row.id,
      householdId: row.householdId,
      ownerUserId: row.ownerUserId,
      kind: 'manual',
      name: row.name,
      currency: currencyOf(row.currency),
      isPersonal: row.isPersonal,
      createdAt: row.createdAt,
    };
  }
}
