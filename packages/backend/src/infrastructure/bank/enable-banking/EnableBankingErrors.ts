import {
  BankConsentEndedError,
  BankConsentFlowError,
  BankProviderAuthError,
  BankProviderDataError,
  BankPsuContextError,
  BankRateLimitedError,
  BankTransientError,
  type BankConnectorFailure,
} from '../../../domain/bank/errors.js';

/** Enable Banking's error body: `{ code, message, error }`; `error` is the machine code. */
export interface EnableBankingErrorBody {
  readonly code?: number;
  readonly message?: string;
  readonly error?: string;
}

/**
 * Maps an Enable Banking failure onto the domain errors of plan-banking.md §1.9. The
 * machine `error` code wins over the HTTP status; the body text is never copied into the
 * error, because it can echo request data.
 */
export function mapEnableBankingError(
  status: number,
  errorCode: string | null,
  retryAfter: Date | null,
): BankConnectorFailure {
  switch (errorCode) {
    case 'ASPSP_RATE_LIMIT_EXCEEDED':
      return new BankRateLimitedError(retryAfter);
    case 'EXPIRED_SESSION':
      return new BankConsentEndedError('expired');
    case 'REVOKED_SESSION':
      return new BankConsentEndedError('revoked');
    case 'CLOSED_SESSION':
      return new BankConsentEndedError('closed');
    case 'PSU_HEADER_NOT_PROVIDED':
      return new BankPsuContextError('missing');
    case 'PSU_HEADER_INVALID':
      return new BankPsuContextError('invalid');
    case 'EXPIRED_AUTHORIZATION_CODE':
      return new BankConsentFlowError('expired_authorization_code');
    case 'WRONG_SESSION_STATUS':
      return new BankConsentFlowError('wrong_session_status');
    case null:
    default:
      return mapByStatus(status, errorCode, retryAfter);
  }
}

function mapByStatus(
  status: number,
  errorCode: string | null,
  retryAfter: Date | null,
): BankConnectorFailure {
  if (status === 429) {
    return new BankRateLimitedError(retryAfter);
  }
  if (status === 401) {
    return new BankProviderAuthError();
  }
  if (status >= 500) {
    return new BankTransientError(`HTTP ${status}`);
  }

  return new BankProviderDataError(`HTTP ${status}${errorCode === null ? '' : ` ${errorCode}`}`);
}
