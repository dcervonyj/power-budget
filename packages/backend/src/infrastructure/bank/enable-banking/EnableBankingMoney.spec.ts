import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BankProviderDataError } from '../../../domain/bank/errors.js';
import { TEST_EXPONENTS } from './test-support.js';
import { parseWireAmount, parseWireMagnitude } from './EnableBankingMoney.js';

const EXPONENTS: readonly (readonly [string, number])[] = [
  ['JPY', 0],
  ['PLN', 2],
  ['KWD', 3],
];

const DIGIT = fc.constantFrom(...'0123456789');

function digits(min: number, max: number): fc.Arbitrary<string> {
  return fc.string({ unit: DIGIT, minLength: min, maxLength: max });
}

function expected(sign: string, whole: string, fraction: string, exponent: number): bigint {
  const minor = BigInt(`${whole}${fraction.padEnd(exponent, '0')}` || '0');

  return sign === '-' ? -minor : minor;
}

describe('parseWireAmount (BNK-004 AC2)', () => {
  describe.each(EXPONENTS)('%s (exponent %i)', (currency, exponent) => {
    it('reads any integer-and-fraction string exactly, with no float rounding', () => {
      fc.assert(
        fc.property(
          fc.constantFrom('', '-'),
          digits(1, 30),
          digits(exponent, exponent),
          (sign, whole, fraction) => {
            const wire = exponent === 0 ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;

            expect(parseWireAmount(wire, currency, TEST_EXPONENTS)).toBe(
              expected(sign, whole, exponent === 0 ? '' : fraction, exponent),
            );
          },
        ),
      );
    });

    it('accepts trailing zeros beyond the exponent and reads the same value', () => {
      fc.assert(
        fc.property(
          digits(1, 20),
          digits(exponent, exponent),
          fc.nat(6),
          (whole, fraction, extra) => {
            const padded = `${fraction}${'0'.repeat(extra)}`;
            const wire = padded === '' ? whole : `${whole}.${padded}`;

            expect(parseWireAmount(wire, currency, TEST_EXPONENTS)).toBe(
              expected('', whole, fraction, exponent),
            );
          },
        ),
      );
    });

    it('refuses a non-zero digit beyond the exponent instead of rounding it', () => {
      fc.assert(
        fc.property(
          digits(1, 15),
          digits(exponent, exponent),
          fc.constantFrom('1', '5', '9'),
          (whole, fraction, extra) => {
            expect(() =>
              parseWireAmount(`${whole}.${fraction}${extra}`, currency, TEST_EXPONENTS),
            ).toThrow(BankProviderDataError);
          },
        ),
      );
    });

    it('negates exactly: parse(-x) = -parse(x)', () => {
      fc.assert(
        fc.property(digits(1, 25), (whole) => {
          expect(parseWireAmount(`-${whole}`, currency, TEST_EXPONENTS)).toBe(
            -parseWireAmount(whole, currency, TEST_EXPONENTS),
          );
        }),
      );
    });
  });

  it.each([
    ['0.5', 'PLN', 50n],
    ['0.05', 'PLN', 5n],
    ['0.005', 'KWD', 5n],
    ['1.005', 'KWD', 1005n],
    ['10.50', 'PLN', 1050n],
    ['10.5', 'PLN', 1050n],
    ['-0.01', 'PLN', -1n],
    ['-0', 'PLN', 0n],
    ['0.00', 'PLN', 0n],
    ['123456789012345678.99', 'PLN', 12345678901234567899n],
    ['9007199254740993', 'JPY', 9007199254740993n],
    ['1.10', 'PLN', 110n],
    ['0.30', 'PLN', 30n],
    ['4.35', 'PLN', 435n],
  ])('reads %s %s as %s minor units (x.5 and float-hostile values)', (wire, currency, minor) => {
    expect(parseWireAmount(wire, currency, TEST_EXPONENTS)).toBe(minor);
  });

  it.each([
    '',
    ' ',
    '.5',
    '5.',
    '+1',
    '1e3',
    '1,5',
    ' 1',
    '1 ',
    '1_000',
    'NaN',
    'Infinity',
    '--1',
    '1.2.3',
    '0x10',
    '１２',
    '10.505',
  ])('rejects the malformed amount %j', (wire) => {
    expect(() => parseWireAmount(wire, 'PLN', TEST_EXPONENTS)).toThrow(BankProviderDataError);
  });

  it('rejects any fraction digit of a currency with exponent 0', () => {
    expect(() => parseWireAmount('100.5', 'JPY', TEST_EXPONENTS)).toThrow(BankProviderDataError);
    expect(parseWireAmount('100.0', 'JPY', TEST_EXPONENTS)).toBe(100n);
  });

  it.each(['', 'pln', 'PL', 'PLNN', 'XXX1'])('rejects the currency %j', (currency) => {
    expect(() => parseWireAmount('1.00', currency, TEST_EXPONENTS)).toThrow(BankProviderDataError);
  });

  it('never imports a float path: the amount survives beyond 2^53', () => {
    expect(parseWireAmount('90071992547409.93', 'PLN', TEST_EXPONENTS)).toBe(9007199254740993n);
  });
});

describe('currency exponent source (the currencies table)', () => {
  it('reads the stored exponent, not the ISO or Intl one', () => {
    const stored = new Map([['PLN', 3]]);

    expect(parseWireAmount('1.500', 'PLN', stored)).toBe(1500n);
    expect(parseWireAmount('-1.500', 'PLN', stored)).toBe(-1500n);
    expect(() => parseWireAmount('1.50', 'PLN', stored)).not.toThrow();
    expect(() => parseWireAmount('1.5001', 'PLN', stored)).toThrow(BankProviderDataError);
    expect(parseWireMagnitude('1.500', 'PLN', stored)).toBe(1500n);
  });

  it('rejects a currency the table does not hold', () => {
    expect(() => parseWireAmount('1.00', 'ZZZ', TEST_EXPONENTS)).toThrow(BankProviderDataError);
    expect(() => parseWireMagnitude('1.00', 'ZZZ', TEST_EXPONENTS)).toThrow(BankProviderDataError);
  });
});

describe('parseWireMagnitude', () => {
  it('reads a magnitude and refuses a negative one', () => {
    expect(parseWireMagnitude('9.50', 'PLN', TEST_EXPONENTS)).toBe(950n);
    expect(() => parseWireMagnitude('-9.50', 'PLN', TEST_EXPONENTS)).toThrow(BankProviderDataError);
  });
});
