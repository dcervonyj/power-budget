// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { createHash, randomBytes } from 'node:crypto';
import type { UserId } from '@power-budget/core';
import type {
  AppConfigPort,
  EmailVerificationTokenRepository,
} from '../../../domain/auth/ports.js';
import type { NotificationOutbox } from '../../../domain/notifications/ports.js';

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const TOKEN_BYTES = 32;

export function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Issues a single-use verification token (only its hash is stored, a newer one replaces
 * the older) and queues the email. The raw token travels only in the payload `link`, which
 * the dispatcher strips once the email is sent (SECRET_PAYLOAD_KEYS).
 */
export class EmailVerificationMailer {
  constructor(
    private readonly tokenRepo: EmailVerificationTokenRepository,
    private readonly outbox: NotificationOutbox,
    private readonly config: AppConfigPort,
  ) {}

  async send(userId: UserId): Promise<void> {
    const rawToken = randomBytes(TOKEN_BYTES).toString('hex');
    const tokenHash = hashVerificationToken(rawToken);
    const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

    await this.tokenRepo.replaceForUser({ tokenHash, userId, expiresAt });
    await this.outbox.enqueue({
      kind: 'email_verification',
      recipientUserId: userId,
      payload: { link: this.buildLink(rawToken) },
      dedupeKey: `email_verification:${userId}:${tokenHash}`,
    });
  }

  /** The web app's VerifyEmailScreen (/auth/verify-email) consumes `?token=`. */
  private buildLink(rawToken: string): string {
    const baseUrl = this.config.get('APP_BASE_URL').replace(/\/+$/, '');

    return `${baseUrl}/auth/verify-email?token=${encodeURIComponent(rawToken)}`;
  }
}
