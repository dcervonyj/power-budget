import { AsyncLocalStorage } from 'node:async_hooks';

interface Attempt {
  readonly owned: Set<string>;
  readonly privacyVersion: number | null;
}

/**
 * The outbox rows one row-share attempt inserted. `withHouseholdShare` opens a collector per
 * attempt; the outbox records every row it inserts inside that attempt. A lost row lock discards
 * exactly these ids, never a pending row another evaluation of the same plan queued meanwhile.
 * The attempt also carries the household privacy version it read under its row lock: every row
 * is stamped with it, so the dispatcher can refuse a row a later toggle made stale.
 */
const attempt = new AsyncLocalStorage<Attempt>();

export function runCollectingRows<T>(
  owned: Set<string>,
  work: () => Promise<T>,
  privacyVersion: number | null = null,
): Promise<T> {
  return attempt.run({ owned, privacyVersion }, work);
}

export function recordAttemptRows(rows: readonly { readonly id: string }[]): void {
  const current = attempt.getStore();
  rows.forEach((row) => current?.owned.add(row.id));
}

/** The privacy version to stamp on a row inserted now; null outside a row-share attempt. */
export function attemptPrivacyVersion(): number | null {
  return attempt.getStore()?.privacyVersion ?? null;
}
