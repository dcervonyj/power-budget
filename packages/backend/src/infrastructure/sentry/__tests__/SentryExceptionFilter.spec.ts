import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import type { HttpArgumentsHost } from '@nestjs/common/interfaces';
import type { FastifyReply } from 'fastify';
import { createMock } from '@golevelup/ts-vitest';
import * as Sentry from '@sentry/node';
import { errorStackFrames } from '../../observability/log-fields.js';
import { SentryExceptionFilter, resolveError } from '../SentryExceptionFilter.js';
import {
  InvalidCredentialsError,
  TotpEnrollmentRequiredError,
  TotpLockedError,
  TotpRequiredError,
} from '../../../domain/auth/errors.js';
import {
  BankConnectionInvalidStateError,
  BankRateLimitedError,
} from '../../../domain/bank/errors.js';
import {
  BankAccountNotFoundError,
  PlannedItemNotFoundError,
  TransactionNotFoundError,
} from '../../../domain/transactions/errors.js';
// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { toValidationException } from '../../../presentation/http/validation.js';

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }));

describe('resolveError', () => {
  it('maps bad credentials to 401 invalid_credentials', () => {
    expect(resolveError(new InvalidCredentialsError())).toEqual({
      status: 401,
      body: { statusCode: 401, code: 'invalid_credentials', message: 'Invalid credentials' },
    });
  });

  it('maps a second-factor lockout to 429 too_many_requests', () => {
    expect(resolveError(new TotpLockedError(120))).toEqual({
      status: 429,
      body: {
        statusCode: 429,
        code: 'too_many_requests',
        message: 'Too many attempts, try again later',
      },
    });
  });

  it('maps a missing TOTP at login to 403 requires_totp', () => {
    expect(resolveError(new TotpRequiredError())).toEqual({
      status: 403,
      body: { statusCode: 403, code: 'requires_totp', message: 'TOTP code required' },
    });
  });

  it('maps TOTP enrollment required to 403 requires_totp_enrollment', () => {
    expect(resolveError(new TotpEnrollmentRequiredError())).toEqual({
      status: 403,
      body: {
        statusCode: 403,
        code: 'requires_totp_enrollment',
        message: 'TOTP enrollment required',
      },
    });
  });

  it('maps a not-found domain error to 404 with its code', () => {
    expect(resolveError(new TransactionNotFoundError())).toEqual({
      status: 404,
      body: { statusCode: 404, code: 'transaction_not_found', message: 'Transaction not found' },
    });
  });

  it('maps the tenancy checks (foreign account or planned item) to 404', () => {
    expect(resolveError(new BankAccountNotFoundError())).toEqual({
      status: 404,
      body: { statusCode: 404, code: 'bank_account_not_found', message: 'Bank account not found' },
    });
    expect(resolveError(new PlannedItemNotFoundError())).toEqual({
      status: 404,
      body: { statusCode: 404, code: 'planned_item_not_found', message: 'Planned item not found' },
    });
  });

  it('maps a prefixed plain error and does not leak the detail after the prefix', () => {
    const error = new Error('PLAN_NOT_FOUND: Plan p-1 not found in household h-1');

    expect(resolveError(error)).toEqual({
      status: 404,
      body: { statusCode: 404, code: 'plan_not_found', message: 'Plan not found' },
    });
  });

  it('maps an invalid bank connection state to 409', () => {
    const error = new BankConnectionInvalidStateError(
      'Cannot reconnect a connection with status: active',
    );

    expect(resolveError(error)).toEqual({
      status: 409,
      body: {
        statusCode: 409,
        code: 'bank_connection_invalid_state',
        message: 'Cannot reconnect a connection with status: active',
      },
    });
  });

  it('keeps the code and extra fields of an HttpException object body', () => {
    const exception = new ForbiddenException({
      code: 'requires_totp_enrollment',
      redirectHint: '/auth/totp/enroll',
    });

    expect(resolveError(exception)).toEqual({
      status: 403,
      body: {
        statusCode: 403,
        code: 'requires_totp_enrollment',
        message: 'Forbidden Exception',
        redirectHint: '/auth/totp/enroll',
      },
    });
  });

  it('derives the code from the status for an HttpException with a string message', () => {
    expect(resolveError(new NotFoundException('Household not found'))).toEqual({
      status: 404,
      body: { statusCode: 404, code: 'not_found', message: 'Household not found' },
    });
  });

  it('keeps validation field errors with code validation_failed', () => {
    const exception = toValidationException([
      { property: 'email', constraints: { isEmail: 'email must be an email' }, children: [] },
    ]);

    expect(resolveError(exception)).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'validation_failed',
        message: 'Validation failed',
        errors: [{ field: 'email', messages: ['email must be an email'] }],
      },
    });
  });

  it('uses the status of Fastify client errors such as malformed JSON', () => {
    const fastifyError = Object.assign(new Error('Unexpected token } in JSON'), {
      statusCode: 400,
    });

    expect(resolveError(fastifyError)).toEqual({
      status: 400,
      body: { statusCode: 400, code: 'bad_request', message: 'Unexpected token } in JSON' },
    });
  });

  it('turns unknown errors into a generic 500', () => {
    expect(resolveError(new Error('connection refused at 10.0.0.1'))).toEqual({
      status: 500,
      body: { statusCode: 500, code: 'internal_server_error', message: 'Internal server error' },
    });
    expect(resolveError('not even an error')).toEqual({
      status: 500,
      body: { statusCode: 500, code: 'internal_server_error', message: 'Internal server error' },
    });
  });
});

describe('SentryExceptionFilter', () => {
  const reply = createMock<FastifyReply>();
  const status = reply.status;
  const send = reply.send;
  const headers = reply.headers;
  const httpHost = createMock<HttpArgumentsHost>();
  const host = createMock<ArgumentsHost>();
  const filter = new SentryExceptionFilter();

  beforeEach(() => {
    vi.clearAllMocks();
    status.mockReturnValue(reply);
    headers.mockReturnValue(reply);
    httpHost.getResponse.mockReturnValue(reply);
    host.switchToHttp.mockReturnValue(httpHost);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('sends the mapped body and does not report 4xx to Sentry', () => {
    filter.catch(new BadRequestException('bad'), host);

    expect(status).toHaveBeenCalledWith(400);
    expect(send).toHaveBeenCalledWith({ statusCode: 400, code: 'bad_request', message: 'bad' });
    expect(headers).toHaveBeenCalledWith({});
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('sends Retry-After with a second-factor lockout', () => {
    filter.catch(new TotpLockedError(120), host);

    expect(status).toHaveBeenCalledWith(429);
    expect(headers).toHaveBeenCalledWith({ 'Retry-After': '120' });
  });

  it('answers a provider rate limit with 429 and an HTTP-date Retry-After (CLN-033)', () => {
    filter.catch(new BankRateLimitedError(new Date('2026-10-26T13:30:00Z')), host);

    expect(status).toHaveBeenCalledWith(429);
    expect(headers).toHaveBeenCalledWith({ 'Retry-After': 'Mon, 26 Oct 2026 13:30:00 GMT' });
    expect(send).toHaveBeenCalledWith({
      statusCode: 429,
      code: 'bank_rate_limited',
      message: 'The bank provider is busy, try again later',
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('sends no Retry-After when the provider gave no time', () => {
    filter.catch(new BankRateLimitedError(null), host);

    expect(status).toHaveBeenCalledWith(429);
    expect(headers).toHaveBeenCalledWith({});
  });

  it('logs a 5xx by type and stack frames only, never its message', () => {
    const error = new TypeError('Coffee at Dr Smith 12.50');
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    filter.catch(error, host);

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      { event: 'unhandled_exception', errType: 'TypeError' },
      errorStackFrames(error),
    );
  });

  it('logs a thrown non-error by its type only', () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    filter.catch('Coffee at Dr Smith 12.50', host);

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      { event: 'unhandled_exception', errType: 'string' },
      undefined,
    );
  });

  it('reports unknown errors to Sentry and answers 500', () => {
    const error = new Error('boom');

    filter.catch(error, host);

    expect(status).toHaveBeenCalledWith(500);
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });
});
