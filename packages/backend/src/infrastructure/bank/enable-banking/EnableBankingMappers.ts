import { IsoDate } from '@power-budget/core';
import type { BankTxDirection, BankTxStatus } from '@power-budget/core';
import type {
  BankCatalogEntry,
  BankConsentStatus,
  RawAmount,
  RawBalance,
  RawBankAccount,
  RawTransaction,
} from '../../../domain/bank/entities.js';
import { BankProviderDataError } from '../../../domain/bank/errors.js';
import type {
  EbAccount,
  EbAmount,
  EbAspsp,
  EbBalance,
  EbParty,
  EbSession,
  EbTransaction,
  EbTransactionStatus,
} from './EnableBankingDtos.js';
import type { CurrencyExponents } from './CurrencyExponents.js';
import { parseWireAmount, parseWireMagnitude } from './EnableBankingMoney.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Enable Banking transaction status to ours (plan-banking.md §1.7). A status the table does not
 * know maps to `other`, an explicit state, rather than to booked.
 */
const TX_STATUS: Readonly<Record<EbTransactionStatus, BankTxStatus>> = {
  BOOK: 'booked',
  PDNG: 'pending',
  HOLD: 'pending',
  CNCL: 'cancelled',
  RJCT: 'cancelled',
  SCHD: 'scheduled',
  OTHR: 'other',
};

/** The balance types an account's headline balance is taken from, best first. */
const BALANCE_PREFERENCE: readonly string[] = ['CLBD', 'ITBD', 'CLAV', 'ITAV'];

const CONSENT_STATUS: Readonly<Record<string, BankConsentStatus>> = {
  AUTHORIZED: 'active',
  PENDING_AUTHORIZATION: 'pending_authorization',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
  CLOSED: 'closed',
  CANCELLED: 'failed',
  INVALID: 'failed',
};

export function mapTransactionStatus(status: string): BankTxStatus {
  return isKnownStatus(status) ? TX_STATUS[status] : 'other';
}

export function mapConsentStatus(status: string | null | undefined): BankConsentStatus {
  const mapped = status === null || status === undefined ? undefined : CONSENT_STATUS[status];
  if (mapped === undefined) {
    throw new BankProviderDataError('unknown session status');
  }

  return mapped;
}

/**
 * The consent status of a session. `GET /sessions/{id}` can omit `status` (the recorded response
 * has none): then it is derived from `access.valid_until`, active while it is in the future and
 * expired after. A status that is present but unknown still throws.
 */
export function mapSessionStatus(session: EbSession, now: Date): BankConsentStatus {
  if (session.status !== undefined && session.status !== null) {
    return mapConsentStatus(session.status);
  }
  const until = new Date(session.access.valid_until);
  if (Number.isNaN(until.getTime())) {
    throw new BankProviderDataError('malformed valid_until');
  }

  return until.getTime() > now.getTime() ? 'active' : 'expired';
}

export function mapAspsp(aspsp: EbAspsp): BankCatalogEntry {
  return {
    bankId: `${aspsp.country}:${aspsp.name}`,
    name: aspsp.name,
    countryCode: aspsp.country,
    logoUrl: aspsp.logo ?? null,
    provider: 'enable_banking',
  };
}

/** The account as the sync stores it; `balanceMinor` is the balance picked by `pickBalance`. */
export function mapAccount(account: EbAccount, balanceMinor: bigint | null): RawBankAccount {
  if (account.currency === null) {
    throw new BankProviderDataError('account has no currency');
  }
  if (account.identification_hash === '') {
    throw new BankProviderDataError('account has no identification hash');
  }

  return {
    externalId: account.uid,
    name: account.name ?? account.details ?? account.account_id?.iban ?? 'Account',
    iban: account.account_id?.iban ?? null,
    currency: account.currency,
    balanceMinor,
    identificationHash: account.identification_hash,
  };
}

/** The headline balance of an account in its own currency; never a guessed zero. */
export function pickBalance(
  balances: readonly EbBalance[],
  currency: string,
  exponents: CurrencyExponents,
): bigint {
  const inCurrency = balances.filter((b) => b.balance_amount.currency === currency);
  for (const type of BALANCE_PREFERENCE) {
    const found = inCurrency.find((b) => b.balance_type === type);
    if (found !== undefined) {
      return parseWireAmount(found.balance_amount.amount, currency, exponents);
    }
  }
  const [first] = inCurrency;
  if (first === undefined) {
    throw new BankProviderDataError('account has no balance');
  }

  return parseWireAmount(first.balance_amount.amount, currency, exponents);
}

export function mapBalance(
  accountExternalId: string,
  balance: EbBalance,
  exponents: CurrencyExponents,
): RawBalance {
  return {
    accountExternalId,
    amount: toSignedAmount(balance.balance_amount, exponents),
    balanceType: balance.balance_type,
    referenceDate: toIsoDate(balance.reference_date),
  };
}

/** One transaction; the amount is a magnitude and the credit/debit indicator gives the sign. */
export function mapTransaction(
  accountExternalId: string,
  tx: EbTransaction,
  exponents: CurrencyExponents,
): RawTransaction {
  const direction = directionOf(tx.credit_debit_indicator);
  const sign = direction === 'debit' ? -1n : 1n;
  const { amount, currency } = tx.transaction_amount;
  const amountMinor = sign * parseWireMagnitude(amount, currency, exponents);
  const counterparty = direction === 'debit' ? tx.creditor : tx.debtor;
  const counterpartyAccount = direction === 'debit' ? tx.creditor_account : tx.debtor_account;

  return {
    accountExternalId,
    status: mapTransactionStatus(tx.status),
    entryReference: tx.status === 'BOOK' ? emptyToNull(tx.entry_reference) : null,
    bookingDate: toIsoDate(tx.booking_date),
    valueDate: toIsoDate(tx.value_date),
    transactionDate: toIsoDate(tx.transaction_date),
    amountMinor,
    currency,
    direction,
    originalAmount: originalAmountOf(tx.exchange_rate, sign, exponents),
    counterpartyName: nameOf(counterparty),
    counterpartyIban: counterpartyAccount?.iban ?? null,
    remittance: (tx.remittance_information ?? []).join(' '),
    mcc: emptyToNull(tx.merchant_category_code),
    bankTxCode: bankTxCodeOf(tx),
    balanceAfter: toSignedAmountOrNull(tx.balance_after_transaction, exponents),
  };
}

function isKnownStatus(status: string): status is EbTransactionStatus {
  return Object.prototype.hasOwnProperty.call(TX_STATUS, status);
}

function directionOf(indicator: string): BankTxDirection {
  if (indicator === 'DBIT') {
    return 'debit';
  }
  if (indicator === 'CRDT') {
    return 'credit';
  }

  throw new BankProviderDataError('unknown credit_debit_indicator');
}

/** `exchange_rate.instructed_amount` of an FX payment, signed like the transaction itself. */
function originalAmountOf(
  exchangeRate: unknown,
  sign: bigint,
  exponents: CurrencyExponents,
): RawAmount | null {
  if (exchangeRate === null || exchangeRate === undefined) {
    return null;
  }
  const instructed = isRecord(exchangeRate) ? exchangeRate['instructed_amount'] : undefined;
  if (instructed === null || instructed === undefined) {
    return null;
  }
  if (!isEbAmount(instructed)) {
    throw new BankProviderDataError('malformed instructed_amount');
  }

  return {
    amountMinor: sign * parseWireMagnitude(instructed.amount, instructed.currency, exponents),
    currency: instructed.currency,
  };
}

function toSignedAmount(amount: EbAmount, exponents: CurrencyExponents): RawAmount {
  return {
    amountMinor: parseWireAmount(amount.amount, amount.currency, exponents),
    currency: amount.currency,
  };
}

function toSignedAmountOrNull(
  amount: EbAmount | null,
  exponents: CurrencyExponents,
): RawAmount | null {
  return amount === null ? null : toSignedAmount(amount, exponents);
}

function toIsoDate(value: string | null): IsoDate | null {
  if (value === null || value === '') {
    return null;
  }
  if (!ISO_DATE.test(value)) {
    throw new BankProviderDataError('malformed date');
  }

  return IsoDate.of(value);
}

function bankTxCodeOf(tx: EbTransaction): string | null {
  const code = tx.bank_transaction_code;
  if (code === null) {
    return null;
  }
  const parts = [code.code, code.sub_code].filter(isNonEmpty);

  return parts.length === 0 ? null : parts.join('/');
}

function nameOf(party: EbParty | null): string | null {
  return emptyToNull(party?.name);
}

function emptyToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value.trim() === '' ? null : value;
}

function isNonEmpty(value: string | null): value is string {
  return value !== null && value !== '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isEbAmount(value: unknown): value is EbAmount {
  return (
    isRecord(value) && typeof value['amount'] === 'string' && typeof value['currency'] === 'string'
  );
}
