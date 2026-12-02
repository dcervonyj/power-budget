import { BankProviderDataError } from '../../../domain/bank/errors.js';
import type { CurrencyExponents } from './CurrencyExponents.js';

const WIRE_DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;
const CURRENCY_CODE = /^[A-Z]{3}$/;

/**
 * An Enable Banking amount (a decimal string such as `"-12.50"`) as exact signed minor units of
 * `currency`. The string never goes through a float: digits are split and joined as text, then
 * read as a bigint. The exponent is the one the `currencies` table stores for `currency` (PLN 2, JPY 0, KWD 3).
 *
 * Fraction digits beyond the exponent are accepted only when they are zeros (`"10.500"` PLN);
 * any other digit would need rounding, which an amount must never get, so it is refused.
 * Malformed input (empty, `+1`, `1e3`, `1,5`, ` 1`, `.5`, `5.`) and an unknown currency throw
 * `BankProviderDataError`.
 */
export function parseWireAmount(
  wire: string,
  currency: string,
  exponents: CurrencyExponents,
): bigint {
  const exponent = exponentOf(currency, exponents);
  const match = WIRE_DECIMAL.exec(wire);
  if (match === null) {
    throw new BankProviderDataError('malformed amount');
  }
  const [, sign = '', whole = '', fraction = ''] = match;
  const kept = fraction.slice(0, exponent);
  if (/[1-9]/.test(fraction.slice(exponent))) {
    throw new BankProviderDataError(`amount has more than ${exponent} decimals for ${currency}`);
  }
  const minor = BigInt(`${whole}${kept.padEnd(exponent, '0')}`);

  return sign === '-' ? -minor : minor;
}

/** The amount of a transaction: a magnitude, whose sign comes from the credit/debit indicator. */
export function parseWireMagnitude(
  wire: string,
  currency: string,
  exponents: CurrencyExponents,
): bigint {
  const minor = parseWireAmount(wire, currency, exponents);
  if (wire.startsWith('-')) {
    throw new BankProviderDataError('transaction amount must not be negative');
  }

  return minor;
}

function exponentOf(currency: string, exponents: CurrencyExponents): number {
  if (!CURRENCY_CODE.test(currency)) {
    throw new BankProviderDataError('malformed currency');
  }
  const exponent = exponents.get(currency);
  if (exponent === undefined) {
    throw new BankProviderDataError(`unknown currency ${currency}`);
  }

  return exponent;
}
