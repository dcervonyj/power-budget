import { useEffect, useState } from 'react';
import { RENEWAL_WINDOW_DAYS } from '@power-budget/shared-app';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longest delay a timer takes; a later boundary is reached in several steps. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/**
 * The current time, refreshed at each moment something a consent shows changes: its renewal
 * window opens, the days left drop by one, its access ends. It is also read again whenever the
 * dates change (a load that finished late), so a screen never keeps the time it first rendered.
 */
export function useNow(expiries: readonly (Date | null)[]): Date {
  const [now, setNow] = useState(() => new Date());
  const [tick, setTick] = useState(0);
  const key = expiries.map(keyOf).join('|');

  useEffect(() => {
    const current = new Date();
    setNow(current);
    const next = nextBoundary(expiries, current);
    if (next === null) {
      return undefined;
    }
    const timer = setTimeout(
      () => {
        setTick((count) => count + 1);
      },
      Math.min(next.getTime() - current.getTime(), MAX_DELAY_MS),
    );

    return () => {
      clearTimeout(timer);
    };
    // The expiries are read through their key, so a reloaded list with equal dates keeps its timer.
  }, [key, tick]);

  return now;
}

function keyOf(expiry: Date | null): string {
  return expiry === null ? '' : String(expiry.getTime());
}

/** The first instant after `now` at which a consent shows something new. */
export function nextBoundary(expiries: readonly (Date | null)[], now: Date): Date | null {
  const times = expiries.flatMap(boundariesOf).filter((time) => time > now.getTime());
  if (times.length === 0) {
    return null;
  }

  return new Date(Math.min(...times));
}

/**
 * Days left is the ceiling of the time left in days (`consentStateOf`): it drops one millisecond
 * after each whole-day mark, and the renewal window opens at the 7-day mark the same way.
 */
function boundariesOf(expiry: Date | null): number[] {
  if (expiry === null) {
    return [];
  }
  const dayMarks = Array.from(
    { length: RENEWAL_WINDOW_DAYS },
    (_, index) => expiry.getTime() - (index + 1) * DAY_MS + 1,
  );

  return [...dayMarks, expiry.getTime()];
}
