export class InvalidCredentialsError extends Error {
  constructor() {
    super('INVALID_CREDENTIALS');
    this.name = 'InvalidCredentialsError';
  }
}

/** GOOGLE_OAUTH_CLIENT_ID is not set: Google sign-in is switched off. */
export class GoogleSigninNotConfiguredError extends Error {
  constructor() {
    super('GOOGLE_SIGNIN_NOT_CONFIGURED');
    this.name = 'GoogleSigninNotConfiguredError';
  }
}

/**
 * The nonce in a Google ID token is unknown, expired or already spent. The client can recover
 * by fetching a fresh challenge and asking the user to tap Google again.
 */
export class GoogleChallengeExpiredError extends Error {
  constructor() {
    super('GOOGLE_CHALLENGE_EXPIRED');
    this.name = 'GoogleChallengeExpiredError';
  }
}

/**
 * An account with this email exists but its email was never verified and it has a password:
 * whoever registered it may not own the address, so Google must not take it over.
 */
export class GoogleAccountLinkUnverifiedError extends Error {
  constructor() {
    super('GOOGLE_ACCOUNT_LINK_UNVERIFIED');
    this.name = 'GoogleAccountLinkUnverifiedError';
  }
}

export class TotpRequiredError extends Error {
  constructor() {
    super('TOTP_REQUIRED');
    this.name = 'TotpRequiredError';
  }
}

export class TotpInvalidError extends Error {
  constructor() {
    super('TOTP_INVALID');
    this.name = 'TotpInvalidError';
  }
}

/** Too many wrong second-factor codes for this user (CLN-031); retry after the window. */
export class TotpLockedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('TOTP_LOCKED');
    this.name = 'TotpLockedError';
  }
}

export class MagicLinkExpiredError extends Error {
  constructor() {
    super('MAGIC_LINK_EXPIRED');
    this.name = 'MagicLinkExpiredError';
  }
}

/** The account's email is not verified yet: password login and household creation are blocked. */
export class EmailNotVerifiedError extends Error {
  constructor() {
    super('EMAIL_NOT_VERIFIED');
    this.name = 'EmailNotVerifiedError';
  }
}

/** The email verification token is unknown, already used or expired. */
export class EmailVerificationExpiredError extends Error {
  constructor() {
    super('EMAIL_VERIFICATION_EXPIRED');
    this.name = 'EmailVerificationExpiredError';
  }
}

export class UserNotFoundError extends Error {
  constructor() {
    super('USER_NOT_FOUND');
    this.name = 'UserNotFoundError';
  }
}

export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super('EMAIL_ALREADY_REGISTERED');
    this.name = 'EmailAlreadyRegisteredError';
  }
}

export class InviteExpiredError extends Error {
  constructor() {
    super('INVITE_EXPIRED');
    this.name = 'InviteExpiredError';
  }
}

export class InviteAlreadyUsedError extends Error {
  constructor() {
    super('INVITE_ALREADY_USED');
    this.name = 'InviteAlreadyUsedError';
  }
}

export class EmailMismatchError extends Error {
  constructor() {
    super('EMAIL_MISMATCH');
    this.name = 'EmailMismatchError';
  }
}

export class AlreadyInHouseholdError extends Error {
  constructor() {
    super('ALREADY_IN_HOUSEHOLD');
    this.name = 'AlreadyInHouseholdError';
  }
}

export class TotpEnrollmentRequiredError extends Error {
  readonly code = 'requires_totp_enrollment';
  constructor() {
    super('TOTP enrollment required');
    this.name = 'TotpEnrollmentRequiredError';
  }
}

export class HouseholdNotFoundError extends Error {
  constructor() {
    super('HOUSEHOLD_NOT_FOUND');
    this.name = 'HouseholdNotFoundError';
  }
}

export class HouseholdOwnerRequiredError extends Error {
  constructor() {
    super('HOUSEHOLD_OWNER_REQUIRED');
    this.name = 'HouseholdOwnerRequiredError';
  }
}

export class InviteNotFoundError extends Error {
  constructor() {
    super('INVITE_NOT_FOUND');
    this.name = 'InviteNotFoundError';
  }
}

export class HouseholdFullError extends Error {
  constructor() {
    super('HOUSEHOLD_FULL');
    this.name = 'HouseholdFullError';
  }
}

export class HouseholdNotEmptyError extends Error {
  constructor() {
    super('HOUSEHOLD_NOT_EMPTY');
    this.name = 'HouseholdNotEmptyError';
  }
}

export class CannotInviteSelfError extends Error {
  constructor() {
    super('INVITE_SELF');
    this.name = 'CannotInviteSelfError';
  }
}

export class InvalidOverBudgetThresholdsError extends Error {
  constructor(readonly reason: string) {
    super('INVALID_OVER_BUDGET_THRESHOLDS');
    this.name = 'InvalidOverBudgetThresholdsError';
  }
}
