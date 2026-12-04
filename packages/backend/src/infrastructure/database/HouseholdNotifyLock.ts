import pg from 'pg';
import type { HouseholdId } from '@power-budget/core';

export const HOUSEHOLD_NOTIFY_LOCK = 'HOUSEHOLD_NOTIFY_LOCK';

/** Thrown when the lock connection dropped while the lock was held: Postgres freed the lock. */
export class HouseholdLockLostError extends Error {
  constructor() {
    super('household notification lock lost: the lock connection dropped');
  }
}

/** Thrown to waiters of a lock that was closed (shutdown): they stop waiting at once. */
export class HouseholdLockClosedError extends Error {
  constructor() {
    super('household notification lock is closed');
  }
}

/** Identifies the held advisory lock in `pg_locks`: the lock session's backend pid and the lock key. */
export interface LockFence {
  readonly pid: number;
  readonly key: string;
}

const RETRY_MS = 25;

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
  readonly pid: number;
}

interface Sleeper {
  readonly timer: NodeJS.Timeout;
  readonly wake: () => void;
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
 *
 * DESIGN RULE: this advisory lock only keeps queued work from piling up. It is NOT what makes a
 * decision correct, because it can be lost at any moment (the session drops, Postgres frees it).
 * Correctness comes from the `households` row lock, taken on the same pooled connection and in
 * the same transaction as the writes that depend on the personal-account flag: the toggle takes it
 * FOR UPDATE; the over-budget evaluation and the dispatch pre-send check take it FOR SHARE and
 * read the flag and the amounts while holding it. A stale decision therefore cannot commit, even
 * after the advisory lock is lost.
 */
export class HouseholdNotifyLock {
  private client: pg.Client | null = null;
  private pid = 0;
  private connecting: Promise<pg.Client> | null = null;
  private epoch = 0;
  private closed = false;
  private readonly tails = new Map<string, Promise<void>>();
  private readonly sleepers = new Set<Sleeper>();
  private readonly closedSignal: Promise<void>;
  private readonly aborter = new AbortController();

  constructor(
    private readonly connectionString: string,
    private readonly applicationName = 'power-budget-household-lock',
  ) {
    this.closedSignal = new Promise<void>((resolve) => {
      this.aborter.signal.addEventListener('abort', () => resolve(), { once: true });
    });
  }

  /**
   * `fence` names the held lock so a transaction can check in `pg_locks`, right before it commits,
   * that the lock is still held (see DrizzleAccountRepository.setPersonal).
   */
  async run<T>(
    householdId: HouseholdId,
    work: (assertHeld: () => void, fence: LockFence) => Promise<T>,
  ): Promise<T> {
    this.assertOpen();
    const leave = await this.enter(householdId);
    try {
      const lease = await this.acquire(householdId);
      try {
        const fence = { pid: lease.pid, key: this.keyOf(householdId) };
        const value = await work(() => this.assertHeld(lease), fence);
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

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  /** Stops every waiter (queued or polling) with a closed error, drops held locks and ends the client. */
  async close(): Promise<void> {
    this.closed = true;
    this.aborter.abort();
    this.sleepers.forEach((sleeper) => {
      clearTimeout(sleeper.timer);
      sleeper.wake();
    });
    this.sleepers.clear();
    const current = this.client;
    this.client = null;
    this.epoch += 1;
    // A connect still in flight ends its own client as soon as it resolves (see connect()):
    // wait for it so no session outlives close().
    const pending = this.connecting;
    await current?.end().catch(() => undefined);
    await pending?.catch(() => undefined);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new HouseholdLockClosedError();
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => this.wakeSleeper(sleeper), ms);
      const sleeper: Sleeper = { timer, wake: resolve };
      this.sleepers.add(sleeper);
    });
  }

  private wakeSleeper(sleeper: Sleeper): void {
    this.sleepers.delete(sleeper);
    sleeper.wake();
  }

  private async enter(householdId: HouseholdId): Promise<() => void> {
    const previous = this.tails.get(householdId) ?? Promise.resolve();
    const turn = new Turn();
    const tail = previous.then(() => turn.done);
    this.tails.set(householdId, tail);
    try {
      await Promise.race([previous, this.closedSignal]);
      this.assertOpen();
    } catch (error) {
      this.leave(householdId, turn, tail);
      throw error;
    }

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
      this.assertOpen();
      const lease = await this.tryAcquire(householdId);
      if (lease !== null) {
        this.assertOpen();

        return lease;
      }
      await this.sleep(RETRY_MS);
    }
  }

  private async tryAcquire(householdId: HouseholdId): Promise<Lease | null> {
    try {
      const client = await this.connected();
      const epoch = this.epoch;
      const pid = this.pid;
      const result = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock(hashtext($1)) as locked',
        [this.keyOf(householdId)],
      );

      return result.rows[0]?.locked === true ? { client, epoch, pid } : null;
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
      return Promise.reject(new HouseholdLockClosedError());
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
    const client = new pg.Client({
      connectionString: this.connectionString,
      application_name: this.applicationName,
    });
    client.on('error', () => this.drop(client));
    client.on('end', () => this.drop(client));
    await client.connect();
    if (this.closed) {
      await client.end().catch(() => undefined);
      throw new HouseholdLockClosedError();
    }
    const backend = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
    if (this.closed) {
      await client.end().catch(() => undefined);
      throw new HouseholdLockClosedError();
    }
    this.pid = backend.rows[0]?.pid ?? 0;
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
