import { describe, expect, it } from 'vitest';
import { BankProviderDataError } from '../../../domain/bank/errors.js';
import type { EbSession, EbBalance, EbTransaction, EbAccount } from './EnableBankingDtos.js';
import {
  mapAccount,
  mapAspsp,
  mapBalance as mapBalanceWith,
  mapConsentStatus,
  mapSessionStatus,
  mapTransaction as mapTransactionWith,
  mapTransactionStatus,
  pickBalance as pickBalanceWith,
} from './EnableBankingMappers.js';
import { TEST_EXPONENTS, fixtureAs } from './test-support.js';

function mapTransaction(account: string, row: EbTransaction) {
  return mapTransactionWith(account, row, TEST_EXPONENTS);
}

function mapBalance(account: string, row: EbBalance) {
  return mapBalanceWith(account, row, TEST_EXPONENTS);
}

function pickBalance(balances: readonly EbBalance[], currency: string) {
  return pickBalanceWith(balances, currency, TEST_EXPONENTS);
}

function tx(overrides: Partial<EbTransaction> = {}): EbTransaction {
  const [first] = fixtureAs<{ transactions: EbTransaction[] }>(
    'transactions-pko.json',
  ).transactions;
  if (first === undefined) {
    throw new Error('fixture is empty');
  }

  return { ...first, ...overrides };
}

function balance(type: string, amount: string, currency = 'PLN'): EbBalance {
  return {
    name: type,
    balance_amount: { currency, amount },
    balance_type: type,
    last_change_date_time: null,
    reference_date: null,
    last_committed_transaction: null,
  };
}

describe('mapTransactionStatus (BNK-004 D5)', () => {
  it.each([
    ['BOOK', 'booked'],
    ['PDNG', 'pending'],
    ['HOLD', 'pending'],
    ['CNCL', 'cancelled'],
    ['RJCT', 'cancelled'],
    ['SCHD', 'scheduled'],
    ['OTHR', 'other'],
    ['SOMETHING_NEW', 'other'],
    ['', 'other'],
    ['constructor', 'other'],
  ])('maps %j to %s', (status, expected) => {
    expect(mapTransactionStatus(status)).toBe(expected);
  });
});

describe('mapTransaction (BNK-004 D5)', () => {
  it.each([
    ['DBIT', '9.50', -950n, 'debit'],
    ['CRDT', '9.50', 950n, 'credit'],
    ['DBIT', '0.00', 0n, 'debit'],
    ['CRDT', '0.00', 0n, 'credit'],
  ] as const)('takes the sign of %s %s from the indicator: %s', (indicator, amount, minor, dir) => {
    const mapped = mapTransaction(
      'uid',
      tx({
        credit_debit_indicator: indicator,
        transaction_amount: { currency: 'PLN', amount },
      }),
    );

    expect(mapped.amountMinor).toBe(minor);
    expect(mapped.direction).toBe(dir);
  });

  it('refuses a negative magnitude and an unknown indicator', () => {
    expect(() =>
      mapTransaction('uid', tx({ transaction_amount: { currency: 'PLN', amount: '-1.00' } })),
    ).toThrow(BankProviderDataError);
    expect(() =>
      mapTransaction('uid', tx(JSON.parse('{"credit_debit_indicator":"XXXX"}'))),
    ).toThrow(BankProviderDataError);
  });

  it('maps a PKO debit with its counterparty, code, mcc and balance after', () => {
    const [debit] = fixtureAs<{ transactions: [EbTransaction, ...EbTransaction[]] }>(
      'transactions-pko.json',
    ).transactions;

    expect(mapTransaction('uid-1', debit)).toEqual({
      accountExternalId: 'uid-1',
      status: 'booked',
      entryReference: 'R1',
      bookingDate: '2026-01-02',
      valueDate: null,
      transactionDate: null,
      amountMinor: -950n,
      currency: 'PLN',
      direction: 'debit',
      originalAmount: null,
      counterpartyName: 'Anon Shop',
      counterpartyIban: 'PL00000000000000000000000002',
      remittance: 'Anon payment',
      mcc: '5411',
      bankTxCode: 'PMNT/CCRD',
      balanceAfter: { amountMinor: 9050n, currency: 'PLN' },
    });
  });

  it('uses the debtor as the counterparty of a credit', () => {
    const mapped = mapTransaction(
      'uid',
      tx({
        credit_debit_indicator: 'CRDT',
        creditor: null,
        creditor_account: null,
        debtor: {
          name: 'Anon Employer',
          postal_address: null,
          organisation_id: null,
          private_id: null,
          contact_details: null,
        },
        debtor_account: { iban: 'PL00000000000000000000000003', other: null },
      }),
    );

    expect(mapped.counterpartyName).toBe('Anon Employer');
    expect(mapped.counterpartyIban).toBe('PL00000000000000000000000003');
  });

  it('maps exchange_rate.instructed_amount to originalAmount with the transaction sign', () => {
    const rows = fixtureAs<{ transactions: EbTransaction[] }>('transactions-pko.json').transactions;
    const fx = rows.find((r) => r.entry_reference === 'R3');
    if (fx === undefined) {
      throw new Error('fixture R3 is missing');
    }

    const mapped = mapTransaction('uid', fx);

    expect(mapped.amountMinor).toBe(-3640n);
    expect(mapped.originalAmount).toEqual({ amountMinor: -31668n, currency: 'THB' });
    expect(mapTransaction('uid', { ...fx, credit_debit_indicator: 'CRDT' }).originalAmount).toEqual(
      { amountMinor: 31668n, currency: 'THB' },
    );
  });

  it.each([
    ['no exchange rate', null],
    ['an exchange rate without instructed_amount', { exchange_rate: '4.3' }],
    ['a null instructed_amount', { instructed_amount: null }],
  ])('has no originalAmount for %s', (_name, exchangeRate) => {
    expect(mapTransaction('uid', tx({ exchange_rate: exchangeRate })).originalAmount).toBeNull();
  });

  it('refuses a malformed instructed_amount instead of dropping it', () => {
    expect(() =>
      mapTransaction('uid', tx({ exchange_rate: { instructed_amount: { amount: 5 } } })),
    ).toThrow(BankProviderDataError);
    expect(() =>
      mapTransaction(
        'uid',
        tx({ exchange_rate: { instructed_amount: { amount: '1.999', currency: 'PLN' } } }),
      ),
    ).toThrow(BankProviderDataError);
  });

  it('keeps the entry reference of booked rows only', () => {
    expect(mapTransaction('uid', tx({ status: 'PDNG' })).entryReference).toBeNull();
    expect(mapTransaction('uid', tx({ status: 'BOOK', entry_reference: '' })).entryReference).toBe(
      null,
    );
    expect(mapTransaction('uid', tx({ status: 'BOOK' })).entryReference).toBe('R1');
  });

  it('joins remittance lines and tolerates none', () => {
    expect(mapTransaction('uid', tx({ remittance_information: ['a', 'b'] })).remittance).toBe(
      'a b',
    );
    expect(mapTransaction('uid', tx({ remittance_information: null })).remittance).toBe('');
  });

  it('refuses a malformed date', () => {
    expect(() => mapTransaction('uid', tx({ booking_date: '02/01/2026' }))).toThrow(
      BankProviderDataError,
    );
  });
});

describe('accounts and balances', () => {
  const account = fixtureAs<EbAccount>('account-details.json');

  it('maps an account by identification_hash and the session uid', () => {
    expect(mapAccount(account, 9050n)).toEqual({
      externalId: account.uid,
      name: 'Anon Account',
      iban: 'PL00000000000000000000000001',
      currency: 'PLN',
      balanceMinor: 9050n,
      identificationHash: account.identification_hash,
    });
  });

  it('refuses an account without a currency or a hash', () => {
    expect(() => mapAccount({ ...account, currency: null }, 0n)).toThrow(BankProviderDataError);
    expect(() => mapAccount({ ...account, identification_hash: '' }, 0n)).toThrow(
      BankProviderDataError,
    );
  });

  it.each([
    [[balance('ITAV', '100.00'), balance('ITBD', '90.50')], 9050n],
    [[balance('CLBD', '1.00'), balance('ITBD', '2.00'), balance('CLAV', '3.00')], 100n],
    [[balance('CLAV', '3.00'), balance('ITAV', '4.00')], 300n],
    [[balance('ITAV', '4.00')], 400n],
    [[balance('XPCD', '-7.25')], -725n],
    [[balance('ITBD', '5.00', 'EUR'), balance('XPCD', '6.00')], 600n],
  ])('picks the headline balance of %j: %s', (balances, expected) => {
    expect(pickBalance(balances, 'PLN')).toBe(expected);
  });

  it('refuses an account with no balance in its currency rather than reporting 0', () => {
    expect(() => pickBalance([], 'PLN')).toThrow(BankProviderDataError);
    expect(() => pickBalance([balance('ITAV', '1.00', 'EUR')], 'PLN')).toThrow(
      BankProviderDataError,
    );
  });

  it('maps a balance with its type, signed amount and reference date', () => {
    expect(mapBalance('uid', balance('ITBD', '-2.50'))).toEqual({
      accountExternalId: 'uid',
      amount: { amountMinor: -250n, currency: 'PLN' },
      balanceType: 'ITBD',
      referenceDate: null,
    });
  });

  it('maps an ASPSP to a catalogue entry that carries its country and name', () => {
    expect(
      mapAspsp({
        name: 'PKO Bank Polski',
        country: 'PL',
        logo: 'https://example.test/x.png',
        psu_types: ['personal'],
        auth_methods: [],
      }),
    ).toEqual({
      bankId: 'PL:PKO Bank Polski',
      name: 'PKO Bank Polski',
      countryCode: 'PL',
      logoUrl: 'https://example.test/x.png',
      provider: 'enable_banking',
    });
  });
});

describe('mapConsentStatus', () => {
  it.each([
    ['AUTHORIZED', 'active'],
    ['PENDING_AUTHORIZATION', 'pending_authorization'],
    ['EXPIRED', 'expired'],
    ['REVOKED', 'revoked'],
    ['CLOSED', 'closed'],
    ['CANCELLED', 'failed'],
    ['INVALID', 'failed'],
  ])('maps %s to %s', (status, expected) => {
    expect(mapConsentStatus(status)).toBe(expected);
  });

  it.each([[null], [undefined], ['NEW_STATUS'], ['']])(
    'refuses the unknown status %j',
    (status) => {
      expect(() => mapConsentStatus(status)).toThrow(BankProviderDataError);
    },
  );
});

describe('mapSessionStatus', () => {
  const NOW = new Date('2026-12-02T10:00:00Z');
  const session = (status: string | null | undefined, validUntil: string): EbSession => ({
    ...fixtureAs<EbSession>('session-pko.json'),
    status,
    access: { ...fixtureAs<EbSession>('session-pko.json').access, valid_until: validUntil },
  });

  it('derives active from a future valid_until when the response carries no status', () => {
    expect(mapSessionStatus(session(undefined, '2027-01-01T00:00:00Z'), NOW)).toBe('active');
    expect(mapSessionStatus(session(null, '2027-01-01T00:00:00Z'), NOW)).toBe('active');
  });

  it('derives expired from a past valid_until when the response carries no status', () => {
    expect(mapSessionStatus(session(undefined, '2026-12-01T00:00:00Z'), NOW)).toBe('expired');
  });

  it('prefers a present status and still refuses an unknown one', () => {
    expect(mapSessionStatus(session('REVOKED', '2027-01-01T00:00:00Z'), NOW)).toBe('revoked');
    expect(() => mapSessionStatus(session('NEW', '2027-01-01T00:00:00Z'), NOW)).toThrow(
      BankProviderDataError,
    );
  });
});
