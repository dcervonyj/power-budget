import { randomUUID } from 'node:crypto';
import { Inject } from '@nestjs/common';
import { and, count, eq, gte, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  RATE_LIMIT_COOLDOWN_MS,
  RATE_LIMITED_ERROR_CODE,
  UNATTENDED_FETCH_LIMIT,
  UNATTENDED_WINDOW_MS,
  type BankFetchLedgerRepository,
  type FetchLedgerEntry,
  type FetchReservation,
} from '../../domain/bank/fetch-ledger.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleBankFetchLedgerRepository implements BankFetchLedgerRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async record(entry: FetchLedgerEntry): Promise<string> {
    return this.insert(this.db, entry);
  }

  async reserveUnattended(entry: FetchLedgerEntry): Promise<FetchReservation> {
    return this.db.transaction(async (tx) => {
      // Serialise the decision per account: two workers cannot both see room for one slot.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${entry.accountId}, 0))`);
      const windowStart = new Date(entry.at.getTime() - UNATTENDED_WINDOW_MS);
      const used = await tx
        .select({ n: count() })
        .from(schema.bankFetchLedger)
        .where(
          and(
            eq(schema.bankFetchLedger.accountId, entry.accountId),
            eq(schema.bankFetchLedger.attended, false),
            gte(schema.bankFetchLedger.at, windowStart),
          ),
        );
      if ((used[0]?.n ?? 0) >= UNATTENDED_FETCH_LIMIT) {
        return { granted: false, reason: 'quota_exhausted' } as const;
      }
      const limited = await tx
        .select({ n: count() })
        .from(schema.bankFetchLedger)
        .where(
          and(
            eq(schema.bankFetchLedger.accountId, entry.accountId),
            eq(schema.bankFetchLedger.attended, false),
            eq(schema.bankFetchLedger.errorCode, RATE_LIMITED_ERROR_CODE),
            gte(schema.bankFetchLedger.at, new Date(entry.at.getTime() - RATE_LIMIT_COOLDOWN_MS)),
          ),
        );
      if ((limited[0]?.n ?? 0) > 0) {
        return { granted: false, reason: 'cooling_down' } as const;
      }

      return { granted: true, id: await this.insert(tx, entry) } as const;
    });
  }

  async release(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    await this.db
      .delete(schema.bankFetchLedger)
      .where(inArray(schema.bankFetchLedger.id, [...ids]));
  }

  async recordOutcome(
    id: string,
    httpStatus: number | null,
    errorCode: string | null,
  ): Promise<void> {
    await this.db
      .update(schema.bankFetchLedger)
      .set({ httpStatus, errorCode })
      .where(eq(schema.bankFetchLedger.id, id));
  }

  private async insert(
    executor: Pick<NodePgDatabase<typeof schema>, 'insert'>,
    entry: FetchLedgerEntry,
  ): Promise<string> {
    const id = randomUUID();
    await executor.insert(schema.bankFetchLedger).values({
      id,
      householdId: entry.householdId,
      accountId: entry.accountId,
      connectionId: entry.connectionId,
      at: entry.at,
      callKind: entry.callKind,
      attended: entry.attended,
      httpStatus: entry.httpStatus,
      errorCode: entry.errorCode,
      syncRunId: entry.syncRunId,
    });

    return id;
  }
}
