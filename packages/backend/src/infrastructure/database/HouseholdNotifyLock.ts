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

/** One row-share connection: `lost` flips when the session ends, errors or is killed. */
class RowShare {
  startedAt = new Date();
  privacyVersion = 0;
  lost = false;

  constructor(readonly client: pg.Client) {}

  markLost(): void {
    this.lost = true;
  }

  /** A COMMIT that fails leaves the row lock state unknown: it counts as a loss. */
  async commit(): Promise<void> {
    try {
      await this.client.query('COMMIT');
    } catch {
      this.lost = true;
      throw new HouseholdLockLostError();
    }
  }

  /** True when the connection is gone, found by a probe when no event flipped `lost` yet. */
  async isGone(): Promise<boolean> {
    if (this.lost) {
      return true;
    }
    try {
      await this.client.query('select 1');

      return false;
    } catch {
      this.lost = true;

      return true;
    }
  }

  async probe(): Promise<void> {
    if (this.lost) {
      throw new HouseholdLockLostError();
    }
    try {
      await this.client.query('select 1');
    } catch {
      this.lost = true;
      throw new HouseholdLockLostError();
    }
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
  private readonly shares = new Set<pg.Client>();
  private readonly connectingShares = new Set<Promise<RowShare>>();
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

  /**
   * Holds the `households` row FOR SHARE for the duration of `work`, on a DEDICATED connection (one
   * per call, ended at the end), so it never takes a connection from the pool the work runs on:
   * the work can use any pool size. A personal toggle (FOR UPDATE) waits for the commit that ends
   * this call. `work` gets `probe`, which throws {@link HouseholdLockLostError} once that
   * connection is gone (Postgres then freed the row lock and a toggle may have committed). On
   * EVERY loss path (a probe inside `work`, the final probe, a failed commit, any error that finds the connection gone) `onLost` runs with the
   * database clock at the start of the transaction, before the call fails with the same error, so
   * the caller can undo what it wrote since then.
   */
  async shareRow<T>(
    householdId: HouseholdId,
    work: (probe: () => Promise<void>, privacyVersion: number) => Promise<T>,
    onLost: (startedAt: Date) => Promise<void>,
  ): Promise<T> {
    this.assertOpen();
    const share = await this.opening(this.openShare(householdId));
    try {
      const value = await work(() => share.probe(), share.privacyVersion);
      await share.probe();
      await share.commit();

      return value;
    } catch (error) {
      if (await share.isGone()) {
        // Release the row lock BEFORE the cleanup needs a pooled connection: a toggle that waits
        // on this lock may hold the only pooled connection (a failed COMMIT leaves the lock live).
        await this.endShare(share);
        await onLost(share.startedAt);

        throw new HouseholdLockLostError();
      }
      throw error;
    } finally {
      await this.endShare(share);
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
    const shares = [...this.shares];
    this.client = null;
    this.epoch += 1;
    // A connect still in flight ends its own client as soon as it resolves (see connect()):
    // wait for it so no session outlives close().
    const pending = this.connecting;
    await current?.end().catch(() => undefined);
    await Promise.all(shares.map((share) => share.end().catch(() => undefined)));
    await pending?.catch(() => undefined);
    await Promise.allSettled([...this.connectingShares]);
  }

  private async endShare(share: RowShare): Promise<void> {
    this.shares.delete(share.client);
    await share.client.end().catch(() => undefined);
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
    const client = this.newClient(this.applicationName);
    client.on('error', () => this.drop(client));
    client.on('end', () => this.drop(client));
    await client.connect();
    try {
      if (this.closed) {
        throw new HouseholdLockClosedError();
      }
      const backend = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
      if (this.closed) {
        throw new HouseholdLockClosedError();
      }
      this.pid = backend.rows[0]?.pid ?? 0;
      this.client = client;

      return client;
    } catch (error) {
      // Connected but not stored: nobody else can end this session.
      await client.end().catch(() => undefined);
      throw error;
    }
  }

  /** The one place that creates a session: the lock connection and every row-share connection. */
  private newClient(applicationName: string): pg.Client {
    return new pg.Client({
      connectionString: this.connectionString,
      application_name: applicationName,
    });
  }

  /** Tracks a share connect in flight so close() waits for it (it ends its own client when it finds the lock closed). */
  private async opening(connect: Promise<RowShare>): Promise<RowShare> {
    this.connectingShares.add(connect);
    try {
      return await connect;
    } finally {
      this.connectingShares.delete(connect);
    }
  }

  private async openShare(householdId: HouseholdId): Promise<RowShare> {
    const client = this.newClient(`${this.applicationName}-share`);
    const share = new RowShare(client);
    client.on('error', () => share.markLost());
    client.on('end', () => share.markLost());
    await client.connect();
    this.shares.add(client);
    try {
      this.assertOpen();
      await client.query('BEGIN');
      // A trusted household id handed in by the caller: the lock must see the row whatever the scope.
      await client.query("select set_config('app.rls_bypass', 'on', true)");
      const row = await client.query<{ version: number }>(
        'select privacy_version as version from households where id = $1 for share',
        [householdId],
      );
      share.privacyVersion = row.rows[0]?.version ?? 0;
      const now = await client.query<{ startedAt: Date }>('select now() as "startedAt"');
      share.startedAt = now.rows[0]?.startedAt ?? new Date();

      return share;
    } catch (error) {
      this.shares.delete(client);
      await client.end().catch(() => undefined);
      throw error;
    }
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
