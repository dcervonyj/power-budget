import type { RawBalance } from './entities.js';

/** The balance types the headline figure is taken from, best first (ISO 20022 codes). */
const HEADLINE_BALANCE_TYPES: readonly string[] = ['CLBD', 'ITBD', 'CLAV', 'ITAV'];

/**
 * The headline balance of an account in its own currency, in minor units; null when the bank
 * reported none in that currency (the balance stays unknown, never a guessed zero).
 */
export function headlineBalance(balances: readonly RawBalance[], currency: string): bigint | null {
  const inCurrency = balances.filter((b) => b.amount.currency === currency);
  for (const type of HEADLINE_BALANCE_TYPES) {
    const found = inCurrency.find((b) => b.balanceType === type);
    if (found !== undefined) {
      return found.amount.amountMinor;
    }
  }

  return inCurrency[0]?.amount.amountMinor ?? null;
}
