// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { createHash, randomBytes } from 'node:crypto';
import type { NotificationEventId, UserId } from '@power-budget/core';
import type { NewVerification } from '../../../domain/auth/entities.js';
import type {
  AppConfigPort,
  EmailVerificationTokenRepository,
} from '../../../domain/auth/ports.js';
import type { NotificationDispatchQueue } from '../../../domain/notifications/ports.js';

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const TOKEN_BYTES = 32;

export function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Issues a single-use verification token (only its hash is stored, a newer one replaces
 * the older) and queues the email. The raw token travels only in the payload `link`, which
 * the dispatcher strips once the email is sent (SECRET_PAYLOAD_KEYS).
 *
 * The token and the queued email are written in one transaction (AUTH-002): either both
 * exist or neither does. Registration writes them with the user (`prepare`, then `dispatch`).
 */
export class EmailVerificationMailer {
  constructor(
    private readonly tokenRepo: EmailVerificationTokenRepository,
    private readonly dispatchQueue: NotificationDispatchQueue,
    private readonly config: AppConfigPort,
  ) {}

  /** A fresh token and its email, not stored yet. */
  prepare(userId: UserId): NewVerification {
    const rawToken = randomBytes(TOKEN_BYTES).toString('hex');
    const tokenHash = hashVerificationToken(rawToken);

    return {
      tokenHash,
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
      notification: {
        dedupeKey: `email_verification:${userId}:${tokenHash}`,
        payload: { link: this.buildLink(rawToken) },
      },
    };
  }

  async send(userId: UserId): Promise<void> {
    const queued = await this.tokenRepo.replaceForUser(userId, this.prepare(userId));
    await this.dispatch(queued);
  }

  /**
   * Hurries a committed outbox row to the dispatcher. A queue failure only delays the mail
   * until the outbox relay cron picks the row up.
   */
  async dispatch(outboxId: NotificationEventId | null): Promise<void> {
    if (outboxId === null) {
      return;
    }
    try {
      await this.dispatchQueue.schedule(outboxId);
    } catch {
      // The row is committed; the relay cron delivers it a few minutes later.
    }
  }

  /** The web app's VerifyEmailScreen (/auth/verify-email) consumes `?token=`. */
  private buildLink(rawToken: string): string {
    const baseUrl = this.config.get('APP_BASE_URL').replace(/\/+$/, '');

    return `${baseUrl}/auth/verify-email?token=${encodeURIComponent(rawToken)}`;
  }
}
