import { Resend } from 'resend';
import {
  EMAIL_CODE_INVALID_RECIPIENT,
  EmailSendError,
} from '../../domain/notifications/email-failure.js';
import type { EmailChannel, EmailMessage } from '../../domain/notifications/ports.js';

/** A hung Resend call must not stall a dispatch job; the job retries with the same idempotency key. */
export const RESEND_TIMEOUT_MS = 10_000;

/**
 * Resend has no error code of its own for a malformed recipient: it answers 422
 * `validation_error` with a message that starts "Invalid `to` field.".
 */
const INVALID_TO_STATUS = 422;
const INVALID_TO_MESSAGE = /`to`/;

export class ResendEmailChannel implements EmailChannel {
  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string,
    private readonly timeoutMs: number = RESEND_TIMEOUT_MS,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    // Constructed lazily: `new Resend('')` throws, which would crash bootstrap
    // in environments without RESEND_API_KEY (development and tests).
    const client = new Resend(this.apiKey);
    const { error } = await client.emails.send(
      {
        from: message.from ?? this.fromAddress,
        to: message.to,
        subject: message.subject,
        html: message.html,
      },
      // Resend keeps the key for 24 h: a retry of an accepted send is not delivered twice.
      { idempotencyKey: message.idempotencyKey, signal: AbortSignal.timeout(this.timeoutMs) },
    );

    if (error) {
      throw this.toSendError(error);
    }
  }

  /**
   * The SDK hands over whatever JSON the error response carried, so the fields are read
   * as unknown: a body that is not Resend's (a proxy in front of it) has no status or
   * name, which the classifier treats as transient.
   */
  private toSendError(error: {
    readonly message?: unknown;
    readonly statusCode?: unknown;
    readonly name?: unknown;
  }): EmailSendError {
    const message = typeof error.message === 'string' ? error.message : 'no message';
    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : null;
    const name = typeof error.name === 'string' ? error.name : null;
    const invalidRecipient =
      name === 'validation_error' &&
      statusCode === INVALID_TO_STATUS &&
      INVALID_TO_MESSAGE.test(message);

    return new EmailSendError(
      `Resend error: ${message}`,
      statusCode,
      invalidRecipient ? EMAIL_CODE_INVALID_RECIPIENT : name,
    );
  }
}
