// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { uuidv7 } from 'uuidv7';
import { HouseholdId } from '@power-budget/core';
import type {
  EmailVerificationTokenRepository,
  PasswordHashing,
  UserRepository,
} from '../../../domain/auth/ports.js';
import {
  EmailVerificationExpiredError,
  InvalidCredentialsError,
} from '../../../domain/auth/errors.js';
import { emailLocalPart } from '../../../domain/auth/email-local-part.js';
import { hashVerificationToken } from '../services/EmailVerificationMailer.js';

export interface VerifyEmailInput {
  readonly token: string;
  readonly password: string;
}

/**
 * Spends a verification token, stamps the account's email as verified and gives it its
 * household, in one transaction.
 *
 * The registrant's password is required and checked before the token is spent (AUTH-002,
 * pre-hijack): whoever registered an address they do not own cannot be turned into its
 * verified owner by the real owner opening the mail, because the owner never chose that
 * password. A wrong password leaves the link valid.
 */
export class VerifyEmailUseCase {
  constructor(
    private readonly tokenRepo: EmailVerificationTokenRepository,
    private readonly userRepo: UserRepository,
    private readonly passwordHashing: PasswordHashing,
  ) {}

  async execute(input: VerifyEmailInput): Promise<void> {
    const tokenHash = hashVerificationToken(input.token);
    const pending = await this.tokenRepo.find(tokenHash);
    if (pending === null) {
      throw new EmailVerificationExpiredError();
    }

    const user = await this.userRepo.findById(pending.userId);
    if (user === null || user.emailVerifiedAt !== null) {
      throw new EmailVerificationExpiredError();
    }
    if (
      user.passwordHash === null ||
      !(await this.passwordHashing.verify(input.password, user.passwordHash))
    ) {
      throw new InvalidCredentialsError();
    }

    const displayName = emailLocalPart(user.email);
    const verified = await this.tokenRepo.consumeAndVerify(tokenHash, new Date(), {
      id: HouseholdId.of(uuidv7()),
      name: `${displayName}'s household`,
      baseCurrency: 'PLN',
    });
    if (verified === null) {
      throw new EmailVerificationExpiredError();
    }
  }
}
