import pg from 'pg';
import type { HouseholdId } from '@power-budget/core';

export const HOUSEHOLD_NOTIFY_LOCK = 'HOUSEHOLD_NOTIFY_LOCK';

/** Thrown when the lock connection dropped while the lock was held: Postgres freed the lock. */
export class HouseholdLockLostError extends Error {
  constructor() {
    super('household notification lock lost: the lock connection dropped');
  }
}

const RETRY_MS = 25;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Turn {
  readonly done: Promise<void>;
  private readonly resolvers: Array<() => void> = [];

  constructor() {
    this.done = new Promise<void>((resolve) => {
      this.resolvers.push(resolve);
    });
  }

  finish(): void {
    this.resolvers.forEach((resolve) => resolve());
  }
}

interface Lease {
  readonly client: pg.Client;
  readonly epoch: number;
}

/**
 * Per-household mutual exclusion for the notification outbox: the personal-account toggle, the
 * over-budget check and the over-budget send all run under it, so they never interleave.
 *
 * The lock never occupies a pooled connection. It lives on one dedicated `pg.Client` per process
 * (session advisory lock), so the work run under it can always use the normal pool, whatever the
 * pool size. In-process exclusion comes first (a keyed queue, because a session lock is
 * re-entrant within one session); across processes the lock is polled with
 * `pg_try_advisory_lock` every {@link RETRY_MS} ms, never a blocking call on the shared client.
 * If the lock connection drops, Postgres frees the lock: the work then fails with
 * {@link HouseholdLockLostError} (also checked by `assertHeld` right before an irreversible step).
 */
export class HouseholdNotifyLock {
  private client: pg.Client | null = null;
  private connecting: Promise<pg.Client> | null = null;
  private epoch = 0;
  private closed = false;
  private readonly tails = new Map<string, Promise<void>>();

  constructor(private readonly connectionString: string) {}

  async run<T>(householdId: HouseholdId, work: (assertHeld: () => void) => Promise<T>): Promise<T> {
    const leave = await this.enter(householdId);
    try {
      const lease = await this.acquire(householdId);
      try {
        const value = await work(() => this.assertHeld(lease));
        this.assertHeld(lease);

        return value;
      } finally {
        await this.release(householdId, lease);
      }
    } finally {
      leave();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }

  async close(): Promise<void> {
    this.closed = true;
    const current = this.client;
    this.client = null;
    this.epoch += 1;
    await current?.end().catch(() => undefined);
  }

  private async enter(householdId: HouseholdId): Promise<() => void> {
    const previous = this.tails.get(householdId) ?? Promise.resolve();
    const turn = new Turn();
    const tail = previous.then(() => turn.done);
    this.tails.set(householdId, tail);
    await previous;

    return () => this.leave(householdId, turn, tail);
  }

  private leave(householdId: HouseholdId, turn: Turn, tail: Promise<void>): void {
    turn.finish();
    if (this.tails.get(householdId) === tail) {
      this.tails.delete(householdId);
    }
  }

  private async acquire(householdId: HouseholdId): Promise<Lease> {
    for (;;) {
      const lease = await this.tryAcquire(householdId);
      if (lease !== null) {
        return lease;
      }
      await pause(RETRY_MS);
    }
  }

  private async tryAcquire(householdId: HouseholdId): Promise<Lease | null> {
    try {
      const client = await this.connected();
      const epoch = this.epoch;
      const result = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock(hashtext($1)) as locked',
        [this.keyOf(householdId)],
      );

      return result.rows[0]?.locked === true ? { client, epoch } : null;
    } catch {
      // Nothing is held yet: the next poll reconnects.
      return null;
    }
  }

  private async release(householdId: HouseholdId, lease: Lease): Promise<void> {
    if (lease.epoch !== this.epoch) {
      return;
    }
    await lease.client
      .query('select pg_advisory_unlock(hashtext($1))', [this.keyOf(householdId)])
      .catch(() => this.drop(lease.client));
  }

  private assertHeld(lease: Lease): void {
    if (lease.epoch !== this.epoch) {
      throw new HouseholdLockLostError();
    }
  }

  private connected(): Promise<pg.Client> {
    if (this.closed) {
      return Promise.reject(new Error('household notification lock is closed'));
    }
    if (this.client !== null) {
      return Promise.resolve(this.client);
    }
    if (this.connecting === null) {
      this.connecting = this.connect().finally(() => this.stopConnecting());
    }

    return this.connecting;
  }

  private async connect(): Promise<pg.Client> {
    const client = new pg.Client({ connectionString: this.connectionString });
    client.on('error', () => this.drop(client));
    client.on('end', () => this.drop(client));
    await client.connect();
    this.client = client;

    return client;
  }

  private stopConnecting(): void {
    this.connecting = null;
  }

  private drop(client: pg.Client): void {
    if (this.client === client) {
      this.client = null;
      this.epoch += 1;
    }
    client.end().catch(() => undefined);
  }

  private keyOf(householdId: HouseholdId): string {
    return `household-notify:${householdId}`;
  }
}
