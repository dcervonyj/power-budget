import type { FailedAttemptCounter, UserRepository } from '../../../domain/auth/ports.js';
import type { EmailVerificationMailer } from '../services/EmailVerificationMailer.js';

export interface ResendEmailVerificationInput {
  readonly email: string;
}

/** Verification emails one account may get per window; the rest are dropped silently. */
export const MAX_VERIFICATION_EMAILS_PER_WINDOW = 3;
export const VERIFICATION_EMAIL_WINDOW_SECONDS = 60 * 60;

/**
 * Always completes without telling whether the address exists or is already verified (no
 * enumeration). On top of the per-IP and per-email throttle on the route, one account gets at
 * most MAX_VERIFICATION_EMAILS_PER_WINDOW emails per hour, so the endpoint cannot be used to
 * mail-bomb an address.
 */
export class ResendEmailVerificationUseCase {
  constructor(
    private readonly userRepo: UserRepository,
    private readonly mailer: EmailVerificationMailer,
    private readonly attemptCounter: FailedAttemptCounter,
  ) {}

  async execute(input: ResendEmailVerificationInput): Promise<void> {
    const user = await this.userRepo.findByEmail(input.email);
    if (user === null || user.emailVerifiedAt !== null) {
      return;
    }

    const window = await this.attemptCounter.increment(
      `email-verification-sends:${user.id}`,
      VERIFICATION_EMAIL_WINDOW_SECONDS,
    );
    if (window.attempts > MAX_VERIFICATION_EMAILS_PER_WINDOW) {
      return;
    }

    await this.mailer.send(user.id);
  }
}
