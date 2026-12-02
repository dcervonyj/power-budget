// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { uuidv7 } from 'uuidv7';
import { HouseholdId, type UserId } from '@power-budget/core';
import type { User } from '../../../domain/auth/entities.js';
import type {
  FailedAttemptCounter,
  MagicLinkTokenRepository,
  UserRepository,
} from '../../../domain/auth/ports.js';
import {
  MagicLinkExpiredError,
  TotpInvalidError,
  UserNotFoundError,
} from '../../../domain/auth/errors.js';
import { emailLocalPart } from '../../../domain/auth/email-local-part.js';
import type { LoginPolicy } from '../services/LoginPolicy.js';

export interface ConsumeMagicLinkInput {
  readonly token: string;
  readonly totp?: string;
}

export interface ConsumeMagicLinkOutput {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly userId: UserId;
}

/** Wrong TOTP codes one link survives; the last one burns it (CLN-031, audit BE-BUGS-02). */
export const MAX_WRONG_CODES_PER_LINK = 3;
/** As long as a link lives (RequestMagicLinkUseCase), so the count outlives no link. */
const LINK_ATTEMPT_WINDOW_SECONDS = 15 * 60;

export class ConsumeMagicLinkUseCase {
  constructor(
    private readonly magicLinkTokenRepo: MagicLinkTokenRepository,
    private readonly userRepo: UserRepository,
    private readonly loginPolicy: LoginPolicy,
    private readonly attemptCounter: FailedAttemptCounter,
  ) {}

  async execute(input: ConsumeMagicLinkInput): Promise<ConsumeMagicLinkOutput> {
    const tokenHash = createHash('sha256').update(input.token).digest('hex');
    const pending = await this.magicLinkTokenRepo.find(tokenHash);
    if (pending === null) {
      throw new MagicLinkExpiredError();
    }

    const user = await this.userRepo.findById(pending.userId);
    if (user === null) {
      throw new UserNotFoundError();
    }
    // An unverified account's TOTP and password belong to whoever registered the address
    // first, not to the owner who just proved it by opening this link (AUTH-002), so the
    // owner is not asked for that TOTP code; it is wiped below once the link is spent.
    const unverified = user.emailVerifiedAt === null;

    // Second factor first: a missing TOTP code must not burn the link (audit H6).
    if (!unverified) {
      await this.assertSecondFactor(pending.userId, tokenHash, input.totp);
    }

    // Atomic consume: of two concurrent requests only one gets a session (audit M9).
    const consumed = await this.magicLinkTokenRepo.consume(tokenHash);
    if (consumed === null) {
      throw new MagicLinkExpiredError();
    }

    if (unverified) {
      // The link proves the address: drop the registrant's password and TOTP, mark it verified,
      // give it its household and move the session version on, which kills every refresh and
      // access token the registrant may hold. All in one transaction, so there is no revocation
      // left to retry.
      await this.claim(user.id, user.email);
    }

    return this.loginPolicy.issueSession(consumed.userId, await this.currentSessionVersion(user));
  }

  /** The version after a claim, which moved it on in the database. */
  private async currentSessionVersion(user: User): Promise<number> {
    const current = await this.userRepo.findById(user.id);
    if (current === null) {
      throw new UserNotFoundError();
    }

    return current.sessionVersion;
  }

  private async claim(userId: UserId, email: string): Promise<void> {
    const displayName = emailLocalPart(email);
    await this.userRepo.claimUnverifiedAccount(userId, new Date(), {
      id: HouseholdId.of(uuidv7()),
      name: `${displayName}'s household`,
      baseCurrency: 'PLN',
    });
  }

  private async assertSecondFactor(
    userId: UserId,
    tokenHash: string,
    totp: string | undefined,
  ): Promise<void> {
    try {
      await this.loginPolicy.assertSecondFactor(userId, totp);
    } catch (error) {
      if (error instanceof TotpInvalidError) {
        await this.countWrongCode(tokenHash);
      }
      throw error;
    }
  }

  /** After MAX_WRONG_CODES_PER_LINK wrong codes the link is gone; a new one must be requested. */
  private async countWrongCode(tokenHash: string): Promise<void> {
    const key = `magic-link-failures:${tokenHash}`;
    const current = await this.attemptCounter.increment(key, LINK_ATTEMPT_WINDOW_SECONDS);
    if (current.attempts < MAX_WRONG_CODES_PER_LINK) {
      return;
    }

    await this.magicLinkTokenRepo.consume(tokenHash);
    await this.attemptCounter.reset(key);
  }
}
