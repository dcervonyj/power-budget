/**
 * Error classes whose name may appear in a log or a Sentry event (OPS-001): ours and the
 * runtime's/frameworks'. Any other class is logged as `Error`. A message is never logged.
 */
export const LOGGABLE_ERROR_TYPES: ReadonlySet<string> = new Set([
  'AbortError',
  'AggregateError',
  'AlreadyInHouseholdError',
  'AlreadyMappedError',
  'AlreadyTransferError',
  'BadRequestException',
  'BankAccountNotFoundError',
  'BankConnectionAlreadyActiveError',
  'BankConnectionForbiddenError',
  'BankConnectionInvalidStateError',
  'BankConnectionNotFoundError',
  'BankConnectorError',
  'BankConsentEndedError',
  'BankConsentFlowError',
  'BankConsentNotFoundError',
  'BankProviderAuthError',
  'BankProviderDataError',
  'BankProviderNotConfiguredError',
  'BankPsuContextError',
  'BankRateLimitedError',
  'BankTransientError',
  'CannotInviteSelfError',
  'CategoryNotFoundError',
  'ConflictException',
  'CurrencyMismatchError',
  'DatabaseError',
  'DelayedError',
  'DrizzleQueryError',
  'EmailAlreadyRegisteredError',
  'EmailMismatchError',
  'EmailNotVerifiedError',
  'EmailVerificationExpiredError',
  'Error',
  'EvalError',
  'FastifyError',
  'ForbiddenException',
  'FxRateUnavailableError',
  'GoogleAccountLinkUnverifiedError',
  'GoogleChallengeExpiredError',
  'GoogleSigninNotConfiguredError',
  'HouseholdFullError',
  'HouseholdNotEmptyError',
  'HouseholdNotFoundError',
  'HouseholdOwnerRequiredError',
  'HttpException',
  'InternalServerErrorException',
  'InvalidAppConfigError',
  'InvalidCorsOriginError',
  'InvalidCredentialsError',
  'InvalidCursorError',
  'InvalidFxRateError',
  'InvalidIdError',
  'InvalidJwtSecretError',
  'InvalidLocaleError',
  'InvalidMoneyAmountError',
  'InvalidOverBudgetThresholdsError',
  'InviteAlreadyUsedError',
  'InviteExpiredError',
  'InviteNotFoundError',
  'MagicLinkExpiredError',
  'MaxRetriesPerRequestError',
  'MissingEmailConfigError',
  'NotAcceptableException',
  'NotFoundException',
  'NotificationBusyError',
  'PayloadTooLargeException',
  'PeriodCloseFailedError',
  'PlannedItemNotFoundError',
  'QueueUnavailableError',
  'RangeError',
  'ReferenceError',
  'ReplyError',
  'RequestTimeoutException',
  'ServiceUnavailableException',
  'SyntaxError',
  'TimeoutError',
  'TotpEnrollmentRequiredError',
  'TotpInvalidError',
  'TotpLockedError',
  'TotpRequiredError',
  'TransactionCurrencyMismatchError',
  'TransactionNotFoundError',
  'TypeError',
  'URIError',
  'UnauthorizedException',
  'UnknownCurrencyPairError',
  'UnprocessableEntityException',
  'UnrecoverableError',
  'UserNotFoundError',
  'ZodError',
]);

export const FALLBACK_ERROR_TYPE = 'Error';

/** Constructor name when allow-listed, else `Error`. Never the message, never a spoofable `name`. */
export function errorType(err: unknown): string {
  const name = err instanceof Error ? err.constructor.name : '';

  return LOGGABLE_ERROR_TYPES.has(name) ? name : FALLBACK_ERROR_TYPE;
}

/** Error codes (Node, Postgres, Redis) that may be logged; any other code is omitted. */
export const LOGGABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENOENT',
  'EADDRINUSE',
  'ERR_INVALID_ARG_TYPE',
  '23505',
  '23503',
  '57P01',
  '40001',
  '40P01',
]);

export function errorCode(err: unknown): string | undefined {
  const code = err instanceof Error ? Reflect.get(err, 'code') : undefined;

  return typeof code === 'string' && LOGGABLE_ERROR_CODES.has(code) ? code : undefined;
}
