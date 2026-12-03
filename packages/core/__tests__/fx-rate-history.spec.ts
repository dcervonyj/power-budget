import { describe, it, expect } from 'vitest';
import { fxRateHistory } from '../src/logic/fx-rate-history.js';
import { convertOnBookingDate } from '../src/logic/convert-actuals.js';
import type { FxRate } from '../src/domain/currency/entities.js';
import type { IsoDate } from '../src/domain/shared/ids.js';

const id = <T>(s: string): T => s as unknown as T;
const day = (s: string): IsoDate => id(s);

function rate(pair: string, value: string, rateDate: string): FxRate {
  const [baseCurrency, quoteCurrency] = pair.split('/') as ['EUR', 'PLN'];

  return {
    id: id(`fx-${pair}-${rateDate}`),
    baseCurrency,
    quoteCurrency,
    rate: value,
    rateDate: day(rateDate),
    source: 'ecb',
    fetchedAt: id(`${rateDate}T16:00:00Z`),
  };
}

describe('fxRateHistory', () => {
  // 2026-04-03 is Good Friday and 2026-04-06 Easter Monday: ECB publishes on neither.
  const history = fxRateHistory(
    [
      rate('EUR/PLN', '4.30', '2026-04-07'),
      rate('EUR/PLN', '4.20', '2026-04-02'),
      rate('EUR/PLN', '4.10', '2026-04-01'),
      rate('EUR/USD', '1.10', '2026-04-01'),
    ],
    7,
  );

  function eurPlnOn(date: string): string | undefined {
    return history.tableOn(day(date)).get('EUR/PLN')?.rate;
  }

  it('uses the rate published on the day itself', () => {
    expect(eurPlnOn('2026-04-01')).toBe('4.10');
    expect(eurPlnOn('2026-04-02')).toBe('4.20');
    expect(eurPlnOn('2026-04-07')).toBe('4.30');
  });

  it('uses the nearest previous published day on a weekend or holiday', () => {
    expect(eurPlnOn('2026-04-03')).toBe('4.20'); // holiday
    expect(eurPlnOn('2026-04-04')).toBe('4.20'); // Saturday
    expect(eurPlnOn('2026-04-05')).toBe('4.20'); // Sunday
    expect(eurPlnOn('2026-04-06')).toBe('4.20'); // holiday
  });

  it('never uses a rate published after the day', () => {
    expect(eurPlnOn('2026-03-31')).toBeUndefined();
  });

  it('stops carrying a rate forward after maxAgeDays', () => {
    expect(eurPlnOn('2026-04-14')).toBe('4.30'); // exactly 7 days old
    expect(eurPlnOn('2026-04-15')).toBeUndefined(); // 8 days old
  });

  it('resolves every pair on its own: a stale pair is absent, a fresh one stays', () => {
    const table = history.tableOn(day('2026-04-09'));

    expect(table.get('EUR/PLN')?.rate).toBe('4.30');
    expect(table.has('EUR/USD')).toBe(false); // last published 8 days before
  });

  it('has no rates at all without stored rows', () => {
    expect(fxRateHistory([], 7).tableOn(day('2026-04-01')).size).toBe(0);
  });
});

describe('convertOnBookingDate', () => {
  const history = fxRateHistory(
    [rate('EUR/PLN', '4.00', '2026-04-01'), rate('EUR/PLN', '4.50', '2026-04-02')],
    7,
  );

  it('converts with the rate of the booking date', () => {
    const amount = { amountMinor: -1000n, currency: 'EUR' as const };

    expect(convertOnBookingDate({ amount, bookedAt: day('2026-04-01') }, 'PLN', history)).toEqual({
      amountMinor: -4000n,
      currency: 'PLN',
    });
    expect(convertOnBookingDate({ amount, bookedAt: day('2026-04-02') }, 'PLN', history)).toEqual({
      amountMinor: -4500n,
      currency: 'PLN',
    });
  });

  it('returns null when there is no rate, and the amount itself in the base currency', () => {
    const usd = { amountMinor: -100n, currency: 'USD' as const };
    const pln = { amountMinor: -100n, currency: 'PLN' as const };

    expect(convertOnBookingDate({ amount: usd, bookedAt: day('2026-04-01') }, 'PLN', history)).toBe(
      null,
    );
    expect(convertOnBookingDate({ amount: pln, bookedAt: day('2020-01-01') }, 'PLN', history)).toBe(
      pln,
    );
  });
});
