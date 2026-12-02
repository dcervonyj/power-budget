// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { uuidv7 } from 'uuidv7';
import { UserId } from '@power-budget/core';
import type {
  UserRepository,
  UserRegistrationRepository,
  PasswordHashing,
} from '../../../domain/auth/ports.js';
import { EmailAlreadyRegisteredError } from '../../../domain/auth/errors.js';
import { emailLocalPart } from '../../../domain/auth/email-local-part.js';
import type { EmailVerificationMailer } from '../services/EmailVerificationMailer.js';
import type { LocaleCode } from '../../../domain/auth/entities.js';

export interface RegisterUserInput {
  readonly email: string;
  readonly password: string;
  readonly locale?: LocaleCode;
}

/** No session: the account stays unverified until its email link is followed (AUTH-002). */
export interface RegisterUserOutput {
  readonly userId: UserId;
}

export class RegisterUserUseCase {
  constructor(
    private readonly userRepo: UserRepository,
    private readonly registrationRepo: UserRegistrationRepository,
    private readonly passwordHashing: PasswordHashing,
    private readonly verificationMailer: EmailVerificationMailer,
  ) {}

  async execute(input: RegisterUserInput): Promise<RegisterUserOutput> {
    // Fast path only: a concurrent registration of the same email is caught by the unique
    // index inside `register` (CLN-033).
    const existing = await this.userRepo.findByEmail(input.email);
    if (existing !== null) {
      throw new EmailAlreadyRegisteredError();
    }

    const passwordHash = await this.passwordHashing.hash(input.password);
    const userId = UserId.of(uuidv7());
    const displayName = emailLocalPart(input.email);

    // User, verification token and queued email in one transaction: a failure leaves no rows,
    // so a retry registers again instead of hitting 409. The household comes with the
    // verification (AUTH-002).
    const queued = await this.registrationRepo.register({
      user: {
        id: userId,
        email: input.email,
        displayName,
        defaultLocale: input.locale ?? 'en',
        passwordHash,
      },
      verification: this.verificationMailer.prepare(userId),
    });
    await this.verificationMailer.dispatch(queued);

    return { userId };
  }
}
