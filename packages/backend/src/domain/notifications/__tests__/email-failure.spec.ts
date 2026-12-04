import { describe, it, expect } from 'vitest';
import {
  classifyEmailFailure,
  EMAIL_CODE_INVALID_RECIPIENT,
  EmailSendError,
  NOTIFICATION_FAILURE_REASONS,
  type EmailFailureClass,
} from '../email-failure.js';

const TRANSIENT: EmailFailureClass = { kind: 'transient' };

function sendError(statusCode: number | null, code: string | null): EmailSendError {
  return new EmailSendError('Resend error: details for user@example.com', statusCode, code);
}

describe('classifyEmailFailure', () => {
  it.each<[string, number | null, string | null, EmailFailureClass]>([
    [
      'malformed recipient',
      422,
      EMAIL_CODE_INVALID_RECIPIENT,
      { kind: 'permanent', reason: 'invalid_recipient' },
    ],
    [
      'missing API key',
      401,
      'missing_api_key',
      { kind: 'permanent', reason: 'provider_not_authorized' },
    ],
    [
      'invalid API key',
      403,
      'invalid_api_key',
      { kind: 'permanent', reason: 'provider_not_authorized' },
    ],
    [
      'unverified sender domain',
      403,
      'validation_error',
      { kind: 'permanent', reason: 'provider_not_authorized' },
    ],
    [
      'other validation error',
      422,
      'validation_error',
      { kind: 'permanent', reason: 'provider_rejected' },
    ],
    [
      'missing field',
      422,
      'missing_required_field',
      { kind: 'permanent', reason: 'provider_rejected' },
    ],
    [
      'idempotency key reused with another body',
      409,
      'invalid_idempotent_request',
      { kind: 'permanent', reason: 'provider_rejected' },
    ],
    ['not found', 404, 'not_found', { kind: 'permanent', reason: 'provider_rejected' }],
    ['4xx without a code', 400, null, { kind: 'permanent', reason: 'provider_rejected' }],
    ['rate limit', 429, 'rate_limit_exceeded', TRANSIENT],
    ['daily quota', 429, 'daily_quota_exceeded', TRANSIENT],
    ['monthly quota', 429, 'monthly_quota_exceeded', TRANSIENT],
    ['429 without a code', 429, null, TRANSIENT],
    ['request timeout', 408, null, TRANSIENT],
    ['overlapping idempotent attempt', 409, 'concurrent_idempotent_requests', TRANSIENT],
    ['provider 500', 500, 'internal_server_error', TRANSIENT],
    ['gateway 502 with a non-JSON body', 502, 'application_error', TRANSIENT],
    ['proxy 403 with a non-JSON body', 403, 'application_error', TRANSIENT],
    ['503 without a code', 503, null, TRANSIENT],
    ['no HTTP answer', null, 'application_error', TRANSIENT],
    ['no status and no code', null, null, TRANSIENT],
    ['a redirect status', 302, null, TRANSIENT],
  ])('%s (status %s, code %s)', (_name, statusCode, code, expected) => {
    expect(classifyEmailFailure(sendError(statusCode, code))).toEqual(expected);
  });

  it.each<[string, unknown]>([
    ['a plain Error (template render failure)', new Error('Template not found')],
    ['a network error', new TypeError('fetch failed')],
    ['an abort', new DOMException('The operation was aborted', 'TimeoutError')],
    ['a thrown string', 'boom'],
    ['undefined', undefined],
    ['an object that only looks like a send error', { statusCode: 422, code: 'validation_error' }],
  ])('keeps the retry for an unknown error: %s', (_name, error) => {
    expect(classifyEmailFailure(error)).toEqual(TRANSIENT);
  });

  it('only ever returns an allow-listed reason', () => {
    const statuses = [null, 200, 302, 400, 401, 403, 404, 408, 409, 422, 425, 429, 451, 500, 503];
    const codes = [null, EMAIL_CODE_INVALID_RECIPIENT, 'validation_error', 'never_seen_before'];
    const reasons = statuses.flatMap((status) =>
      codes.map((code) => classifyEmailFailure(sendError(status, code))),
    );

    for (const result of reasons) {
      if (result.kind === 'permanent') {
        expect(NOTIFICATION_FAILURE_REASONS).toContain(result.reason);
      }
    }
    expect(reasons.some((result) => result.kind === 'permanent')).toBe(true);
  });
});
