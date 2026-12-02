import { describe, expect, it } from 'vitest';
import {
  BankConsentEndedError,
  BankConsentFlowError,
  BankProviderAuthError,
  BankProviderDataError,
  BankPsuContextError,
  BankRateLimitedError,
  BankTransientError,
} from '../../../domain/bank/errors.js';
import { mapEnableBankingError } from './EnableBankingErrors.js';

const RETRY = new Date('2026-12-02T12:00:00Z');

interface Row {
  readonly name: string;
  readonly status: number;
  readonly code: string | null;
  readonly expected: Error;
}

// One row per line of plan-banking.md §1.9 (the Wise webhook and PKO email rows are not EB errors).
const TABLE: readonly Row[] = [
  { name: 'HTTP 429', status: 429, code: null, expected: new BankRateLimitedError(RETRY) },
  {
    name: 'ASPSP_RATE_LIMIT_EXCEEDED',
    status: 429,
    code: 'ASPSP_RATE_LIMIT_EXCEEDED',
    expected: new BankRateLimitedError(RETRY),
  },
  {
    name: 'ASPSP_RATE_LIMIT_EXCEEDED on 422',
    status: 422,
    code: 'ASPSP_RATE_LIMIT_EXCEEDED',
    expected: new BankRateLimitedError(RETRY),
  },
  {
    name: 'EXPIRED_SESSION',
    status: 422,
    code: 'EXPIRED_SESSION',
    expected: new BankConsentEndedError('expired'),
  },
  {
    name: 'REVOKED_SESSION',
    status: 422,
    code: 'REVOKED_SESSION',
    expected: new BankConsentEndedError('revoked'),
  },
  {
    name: 'CLOSED_SESSION',
    status: 422,
    code: 'CLOSED_SESSION',
    expected: new BankConsentEndedError('closed'),
  },
  {
    name: 'PSU_HEADER_NOT_PROVIDED',
    status: 400,
    code: 'PSU_HEADER_NOT_PROVIDED',
    expected: new BankPsuContextError('missing'),
  },
  {
    name: 'PSU_HEADER_INVALID',
    status: 400,
    code: 'PSU_HEADER_INVALID',
    expected: new BankPsuContextError('invalid'),
  },
  {
    name: 'EXPIRED_AUTHORIZATION_CODE',
    status: 422,
    code: 'EXPIRED_AUTHORIZATION_CODE',
    expected: new BankConsentFlowError('expired_authorization_code'),
  },
  {
    name: 'WRONG_SESSION_STATUS',
    status: 422,
    code: 'WRONG_SESSION_STATUS',
    expected: new BankConsentFlowError('wrong_session_status'),
  },
  { name: 'HTTP 500', status: 500, code: null, expected: new BankTransientError('HTTP 500') },
  {
    name: 'HTTP 503 with a code',
    status: 503,
    code: 'ASPSP_ERROR',
    expected: new BankTransientError('HTTP 503'),
  },
  { name: 'HTTP 401 (bad JWT)', status: 401, code: null, expected: new BankProviderAuthError() },
  {
    name: 'unknown 4xx',
    status: 400,
    code: 'SOMETHING_NEW',
    expected: new BankProviderDataError('HTTP 400 SOMETHING_NEW'),
  },
];

describe('mapEnableBankingError', () => {
  it.each(TABLE)('$name', ({ status, code, expected }) => {
    const mapped = mapEnableBankingError(status, code, RETRY);

    expect(mapped).toBeInstanceOf(expected.constructor);
    expect(mapped).toEqual(expected);
  });
});
