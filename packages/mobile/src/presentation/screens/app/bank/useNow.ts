import { useEffect, useState } from 'react';
import { RENEWAL_WINDOW_DAYS } from '@power-budget/shared-app';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longest delay a timer takes; a later boundary is reached in several steps. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/**
 * The current time, refreshed at each moment a consent changes state: when its renewal window
 * opens (the banner appears) and when its access ends (the banner goes). Without it the screen
 * would keep the state of the moment it rendered.
 */
export function useNow(expiries: readonly (Date | null)[]): Date {
  const [now, setNow] = useState(() => new Date());
  const key = expiries.map(keyOf).join('|');

  useEffect(() => {
    const next = nextBoundary(expiries, now);
    if (next === null) {
      return undefined;
    }
    const timer = setTimeout(
      () => {
        setNow(new Date());
      },
      Math.min(next.getTime() - now.getTime() + 1, MAX_DELAY_MS),
    );

    return () => {
      clearTimeout(timer);
    };
    // The expiries are read through their key, so a reloaded list with equal dates keeps its timer.
  }, [key, now]);

  return now;
}

function keyOf(expiry: Date | null): string {
  return expiry === null ? '' : String(expiry.getTime());
}

/** The first moment after `now` at which a consent enters its renewal window or ends. */
export function nextBoundary(expiries: readonly (Date | null)[], now: Date): Date | null {
  const times = expiries.flatMap(boundariesOf).filter((time) => time > now.getTime());
  if (times.length === 0) {
    return null;
  }

  return new Date(Math.min(...times));
}

function boundariesOf(expiry: Date | null): number[] {
  if (expiry === null) {
    return [];
  }

  return [expiry.getTime() - RENEWAL_WINDOW_DAYS * DAY_MS, expiry.getTime()];
}
