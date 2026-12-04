/**
 * Why an outbox row was given up on. Stored in `notifications_outbox.failure_reason`;
 * only these fixed values are written, never a provider message (it can quote an address).
 */
export const NOTIFICATION_FAILURE_REASONS = [
  'recipient_not_found',
  'email_bouncing',
  /** The provider refused the recipient address as malformed. */
  'invalid_recipient',
  /** The provider refused our key or sender (401/403): bad API key, unverified domain. */
  'provider_not_authorized',
  /** Any other request the provider will never accept (remaining 4xx). */
  'provider_rejected',
  /** Transient or unknown errors on every one of MAX_DISPATCH_ATTEMPTS attempts. */
  'attempts_exhausted',
] as const;

export type NotificationFailureReason = (typeof NOTIFICATION_FAILURE_REASONS)[number];

/** Provider code an EmailChannel sets when the provider refused the recipient address itself. */
export const EMAIL_CODE_INVALID_RECIPIENT = 'invalid_recipient';

/**
 * A send the email provider answered with an error. `statusCode` is null when no HTTP
 * answer arrived (network error, timeout); `code` is the provider's own error code.
 */
export class EmailSendError extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'EmailSendError';
  }
}

export type EmailFailureClass =
  | { readonly kind: 'permanent'; readonly reason: NotificationFailureReason }
  | { readonly kind: 'transient' };

const TRANSIENT: EmailFailureClass = { kind: 'transient' };

/** Provider codes worth another attempt whatever status they arrive with. */
const TRANSIENT_CODES: readonly string[] = [
  'rate_limit_exceeded',
  'daily_quota_exceeded',
  'monthly_quota_exceeded',
  // A retry overlapped an attempt the provider is still processing under the same key.
  'concurrent_idempotent_requests',
  'application_error',
  'internal_server_error',
];

/** 4xx statuses that describe the moment, not the request. */
const TRANSIENT_STATUSES: readonly number[] = [408, 425, 429];

const NOT_AUTHORIZED_STATUSES: readonly number[] = [401, 403];

/**
 * Permanent: the same request can never succeed, so a retry only delays the failed mark.
 * Everything else is transient, including errors this function does not know (a render
 * failure, a network error, a 5xx): those keep the retry with backoff and are given up
 * on only after MAX_DISPATCH_ATTEMPTS.
 */
export function classifyEmailFailure(error: unknown): EmailFailureClass {
  if (!(error instanceof EmailSendError)) {
    return TRANSIENT;
  }
  if (error.code !== null && TRANSIENT_CODES.includes(error.code)) {
    return TRANSIENT;
  }
  const status = error.statusCode;
  if (status === null || status < 400 || status >= 500 || TRANSIENT_STATUSES.includes(status)) {
    return TRANSIENT;
  }
  if (error.code === EMAIL_CODE_INVALID_RECIPIENT) {
    return { kind: 'permanent', reason: 'invalid_recipient' };
  }
  if (NOT_AUTHORIZED_STATUSES.includes(status)) {
    return { kind: 'permanent', reason: 'provider_not_authorized' };
  }

  return { kind: 'permanent', reason: 'provider_rejected' };
}
