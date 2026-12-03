import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { HouseholdId } from '@power-budget/core';
import * as schema from '../../../drizzle/schema.js';

type Db = NodePgDatabase<typeof schema>;
export type HouseholdTx = Parameters<Parameters<Db['transaction']>[0]>[0];

type Attempt<T> = { readonly locked: false } | { readonly locked: true; readonly value: T };

/** Holders per process: each keeps one pooled connection and needs another for its work. */
export const MAX_LOCK_HOLDERS = 4;
const RETRY_MS = 25;

class Slots {
  private free = MAX_LOCK_HOLDERS;
  private readonly waiting: Array<() => void> = [];

  async take(): Promise<void> {
    if (this.free > 0) {
      this.free -= 1;

      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  give(): void {
    const next = this.waiting.shift();
    if (next === undefined) {
      this.free += 1;

      return;
    }
    next();
  }
}

const slots = new Slots();

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attempt<T>(
  db: Db,
  householdId: HouseholdId,
  work: (tx: HouseholdTx) => Promise<T>,
): Promise<Attempt<T>> {
  return db.transaction(async (tx) => {
    const result = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext(${`household-notify:${householdId}`})) as locked`,
    );
    if (result.rows[0]?.locked !== true) {
      return { locked: false };
    }

    return { locked: true, value: await work(tx) };
  });
}

/**
 * Runs `work` in a transaction that holds the per-household notification lock (released at
 * commit or rollback, also when `work` throws). The personal-account toggle and the over-budget
 * check and send all take it, so they never interleave for one household.
 *
 * Pool safety: a waiter holds no connection (it queues for a slot in this process, then polls
 * `pg_try_advisory_xact_lock` in short transactions), and at most {@link MAX_LOCK_HOLDERS}
 * holders exist per process. A holder's own work can therefore always get a pooled connection
 * (pool size above MAX_LOCK_HOLDERS), so holders and waiters never starve each other.
 */
export async function withHouseholdNotifyLock<T>(
  db: Db,
  householdId: HouseholdId,
  work: (tx: HouseholdTx) => Promise<T>,
): Promise<T> {
  await slots.take();
  try {
    for (;;) {
      const outcome = await attempt(db, householdId, work);
      if (outcome.locked) {
        return outcome.value;
      }
      await pause(RETRY_MS);
    }
  } finally {
    slots.give();
  }
}
