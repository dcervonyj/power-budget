import type {
  EmailVerificationTokenRepository,
  UserRepository,
} from '../../../domain/auth/ports.js';
import { EmailVerificationExpiredError } from '../../../domain/auth/errors.js';
import { hashVerificationToken } from '../services/EmailVerificationMailer.js';

export interface VerifyEmailInput {
  readonly token: string;
}

/** Spends a verification token and stamps the account's email as verified. */
export class VerifyEmailUseCase {
  constructor(
    private readonly tokenRepo: EmailVerificationTokenRepository,
    private readonly userRepo: UserRepository,
  ) {}

  async execute(input: VerifyEmailInput): Promise<void> {
    const consumed = await this.tokenRepo.consume(hashVerificationToken(input.token));
    if (consumed === null) {
      throw new EmailVerificationExpiredError();
    }

    // False when the owner already verified another way (magic link, Google): still fine.
    await this.userRepo.markEmailVerified(consumed.userId, new Date());
  }
}
