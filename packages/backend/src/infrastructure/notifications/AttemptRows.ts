import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The outbox rows one row-share attempt inserted. `withHouseholdShare` opens a collector per
 * attempt; the outbox records every row it inserts inside that attempt. A lost row lock discards
 * exactly these ids, never a pending row another evaluation of the same plan queued meanwhile.
 */
const attempt = new AsyncLocalStorage<Set<string>>();

export function runCollectingRows<T>(owned: Set<string>, work: () => Promise<T>): Promise<T> {
  return attempt.run(owned, work);
}

export function recordAttemptRows(rows: readonly { readonly id: string }[]): void {
  const owned = attempt.getStore();
  rows.forEach((row) => owned?.add(row.id));
}
