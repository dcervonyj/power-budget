import type { Transaction } from '../domain/transactions/entities.js';
import type { CurrencyCode } from '../domain/shared/currency.js';
import { CURRENCIES } from '../domain/shared/currency.js';
import type { PlannedDirection } from '../domain/plans/enums.js';
import type { IsoDate } from '../domain/shared/ids.js';
import { Money } from '../domain/shared/money.js';
import { resolveFxRate, tryConvertMoney } from './convert-money.js';
import { divideRoundHalfEven } from './fx-ratio.js';
import type { FxRateHistory } from './fx-rate-history.js';

/** An exact amount in minor units of the base currency: `numerator / denominator`, denominator > 0. */
export interface ExactAmount {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export interface ActualsSum {
  /** Exact sum of the converted transactions, oriented by the direction; never rounded. */
  readonly exact: ExactAmount;
  /**
   * Transactions with no rate on their booking date, summed per original
   * currency and oriented by the direction. They are not part of `exact`.
   */
  readonly unconverted: readonly Money[];
}

interface CurrencyDayGroup {
  readonly currency: CurrencyCode;
  readonly bookedAt: IsoDate;
  amountMinor: bigint;
}

export const EXACT_ZERO: ExactAmount = { numerator: 0n, denominator: 1n };

export function addExact(a: ExactAmount, b: ExactAmount): ExactAmount {
  if (a.denominator === b.denominator) {
    return { numerator: a.numerator + b.numerator, denominator: a.denominator };
  }

  return {
    numerator: a.numerator * b.denominator + b.numerator * a.denominator,
    denominator: a.denominator * b.denominator,
  };
}

export function subtractExact(a: ExactAmount, b: ExactAmount): ExactAmount {
  return addExact(a, { numerator: -b.numerator, denominator: b.denominator });
}

/** The one rounding of a displayed figure: half to even, to whole minor units. */
export function roundExact(amount: ExactAmount): bigint {
  return divideRoundHalfEven(amount.numerator, amount.denominator);
}

/** Per-currency sums of several lists, ordered by currency code; zero sums are dropped. */
export function mergeUnconverted(...lists: readonly (readonly Money[])[]): Money[] {
  const sums = new Map<CurrencyCode, bigint>();
  for (const money of lists.flat()) {
    sums.set(money.currency, (sums.get(money.currency) ?? 0n) + money.amountMinor);
  }

  return [...sums.entries()]
    .filter(([, amountMinor]) => amountMinor !== 0n)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amountMinor]) => Money.of(amountMinor, currency));
}

function groupByCurrencyDay(transactions: readonly Transaction[]): CurrencyDayGroup[] {
  const groups = new Map<string, CurrencyDayGroup>();
  for (const tx of transactions) {
    const key = `${tx.amount.currency}|${tx.bookedAt}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, {
        currency: tx.amount.currency,
        bookedAt: tx.bookedAt,
        amountMinor: tx.amount.amountMinor,
      });
    } else {
      group.amountMinor += tx.amount.amountMinor;
    }
  }

  return [...groups.values()];
}

/**
 * Sums transactions in `base`, each at the rate of its own booking date, with
 * full precision: nothing is rounded here. For income, inflows count positive;
 * for expense, outflows count positive and a refund reduces the spend. A
 * transaction with no rate on its booking date is reported in `unconverted`
 * instead of being guessed or failing the whole sum.
 */
export function sumActuals(
  direction: PlannedDirection,
  transactions: readonly Transaction[],
  base: CurrencyCode,
  history: FxRateHistory,
): ActualsSum {
  const sign = direction === 'income' ? 1n : -1n;
  const targetScale = 10n ** BigInt(CURRENCIES[base].minorUnitExponent);
  let exact = EXACT_ZERO;
  const unconverted: Money[] = [];
  for (const group of groupByCurrencyDay(transactions)) {
    const rate = resolveFxRate(group.currency, base, history.tableOn(group.bookedAt));
    if (rate === null) {
      unconverted.push(Money.of(sign * group.amountMinor, group.currency));
      continue;
    }
    const sourceScale = 10n ** BigInt(CURRENCIES[group.currency].minorUnitExponent);
    exact = addExact(exact, {
      numerator: sign * group.amountMinor * rate.numerator * targetScale,
      denominator: rate.denominator * sourceScale,
    });
  }

  return { exact, unconverted: mergeUnconverted(unconverted) };
}

/** One transaction in `base` at the rate of its booking date, or null when there is no rate. */
export function convertOnBookingDate(
  tx: Pick<Transaction, 'amount' | 'bookedAt'>,
  base: CurrencyCode,
  history: FxRateHistory,
): Money | null {
  return tryConvertMoney(tx.amount, base, history.tableOn(tx.bookedAt));
}
