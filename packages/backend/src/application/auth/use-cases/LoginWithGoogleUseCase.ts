// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { uuidv7 } from 'uuidv7';
import { HouseholdId, UserId } from '@power-budget/core';
import type {
  AuthMethodRepository,
  GoogleIdentity,
  GoogleIdentityVerifier,
  GoogleNonceStore,
  UserRegistrationRepository,
  UserRepository,
} from '../../../domain/auth/ports.js';
import {
  GoogleAccountLinkUnverifiedError,
  GoogleChallengeExpiredError,
  GoogleSigninNotConfiguredError,
  InvalidCredentialsError,
} from '../../../domain/auth/errors.js';
import { emailLocalPart } from '../../../domain/auth/email-local-part.js';
import type { User } from '../../../domain/auth/entities.js';
import type { LoginPolicy, SessionTokens } from '../services/LoginPolicy.js';

export interface LoginWithGoogleInput {
  /** The ID token (`credential`) Google Identity Services returned in the browser. */
  readonly idToken: string;
  readonly totp?: string;
}

export type LoginWithGoogleOutput = SessionTokens;

const GOOGLE_CONSUMER_DOMAIN = '@gmail.com';

/** Google is the authority on a gmail.com address or on a Workspace domain it reports as `hd`. */
function isGoogleAuthoritative(identity: GoogleIdentity): boolean {
  if (identity.email.endsWith(GOOGLE_CONSUMER_DOMAIN)) {
    return true;
  }

  return identity.hostedDomain !== null && identity.email.endsWith(`@${identity.hostedDomain}`);
}

/**
 * Google sign-in / sign-up from a Google ID token (CLN-001 / audit C2: the first version
 * trusted a stub provider). The token must be genuine (signature, iss, aud, exp: see
 * GoogleIdentityVerifier), carry a nonce this API issued (one use, replay protection), and
 * `email_verified`. Then, in order:
 *  1. a user already linked to this Google `sub` signs in;
 *  2. else a user with this verified email is linked to the `sub` if Google is authoritative for
 *     that address (gmail.com or the `hd` Workspace domain), unless that account has a
 *     password and an email nobody verified (someone could have registered another person's
 *     address): then 409 and the user signs in with the password;
 *  3. else a new user and household are created, email marked verified.
 * TOTP applies as for every first factor (LoginPolicy, audit H6). The nonce is spent only
 * after the second factor passed, so a TOTP prompt does not burn it.
 */
export class LoginWithGoogleUseCase {
  constructor(
    private readonly clientId: string | null,
    private readonly verifier: GoogleIdentityVerifier,
    private readonly nonceStore: GoogleNonceStore,
    private readonly userRepo: UserRepository,
    private readonly registrationRepo: UserRegistrationRepository,
    private readonly authMethodRepo: AuthMethodRepository,
    private readonly loginPolicy: LoginPolicy,
  ) {}

  async execute(input: LoginWithGoogleInput): Promise<LoginWithGoogleOutput> {
    if (this.clientId === null) {
      throw new GoogleSigninNotConfiguredError();
    }
    const identity = await this.verifier.verify(input.idToken);
    const nonce = await this.requireIssuedNonce(identity);

    const user = await this.resolveUser(identity);
    await this.loginPolicy.assertSecondFactor(user.id, input.totp);

    if (!(await this.nonceStore.consume(nonce))) {
      throw new GoogleChallengeExpiredError();
    }

    return this.loginPolicy.issueSession(user.id, user.sessionVersion);
  }

  private async requireIssuedNonce(identity: GoogleIdentity): Promise<string> {
    // Never find-or-create a user from an unverified or empty identity (audit C2).
    if (!identity.emailVerified || identity.email === '' || identity.subject === '') {
      throw new InvalidCredentialsError();
    }
    if (identity.nonce === null) {
      throw new InvalidCredentialsError();
    }
    if (!(await this.nonceStore.exists(identity.nonce))) {
      throw new GoogleChallengeExpiredError();
    }

    return identity.nonce;
  }

  private async resolveUser(identity: GoogleIdentity): Promise<User> {
    const linkedId = await this.authMethodRepo.findUserIdByGoogleSubject(identity.subject);
    if (linkedId !== null) {
      return this.requireUser(await this.userRepo.findById(linkedId));
    }

    const existing = await this.userRepo.findByEmail(identity.email);
    if (existing === null) {
      return this.createUserWithHousehold(identity);
    }

    return this.linkExistingUser(existing, identity);
  }

  private async linkExistingUser(user: User, identity: GoogleIdentity): Promise<User> {
    const otherSubject = await this.authMethodRepo.findGoogleSubjectOfUser(user.id);
    if (otherSubject !== null && otherSubject !== identity.subject) {
      throw new InvalidCredentialsError();
    }
    // Only an email Google itself vouches for may claim an existing account. Any other
    // address can change owner after Google verified it (domain resale), so the user must
    // prove the account with the password first.
    if (!isGoogleAuthoritative(identity)) {
      throw new GoogleAccountLinkUnverifiedError();
    }
    // An unverified account with a password was registered by someone who never proved the
    // address. Google just did, so the registrant is dropped: password and TOTP go, the email
    // is verified (AUTH-002, pre-hijack).
    if (user.emailVerifiedAt === null) {
      const displayName = emailLocalPart(user.email);
      await this.userRepo.claimUnverifiedAccount(user.id, new Date(), {
        id: HouseholdId.of(uuidv7()),
        name: `${displayName}'s household`,
        baseCurrency: 'PLN',
      });
    }
    await this.authMethodRepo.linkGoogle(user.id, identity.subject);
    // The DB allows one Google subject per user; of two concurrent links only one row wins.
    if ((await this.authMethodRepo.findGoogleSubjectOfUser(user.id)) !== identity.subject) {
      throw new InvalidCredentialsError();
    }

    // Re-read: a claim just moved the session version on.
    return this.requireUser(await this.userRepo.findById(user.id));
  }

  private async createUserWithHousehold(identity: GoogleIdentity): Promise<User> {
    const userId = UserId.of(uuidv7());
    const displayName = emailLocalPart(identity.email);
    const now = new Date();

    // One transaction; a concurrent sign-up of the same email hits the unique index (409).
    await this.registrationRepo.register({
      user: {
        id: userId,
        email: identity.email,
        displayName,
        defaultLocale: 'en',
        passwordHash: null,
        emailVerifiedAt: now,
      },
      household: {
        id: HouseholdId.of(uuidv7()),
        name: `${displayName}'s household`,
        baseCurrency: 'PLN',
      },
      googleSubject: identity.subject,
    });

    return this.requireUser(await this.userRepo.findById(userId));
  }

  private requireUser(user: User | null): User {
    if (user === null) {
      throw new InvalidCredentialsError();
    }

    return user;
  }
}
