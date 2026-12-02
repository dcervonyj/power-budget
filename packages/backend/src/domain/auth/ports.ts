import type {
  UserId,
  HouseholdId,
  EncryptedString,
  HouseholdExportId,
  HouseholdInviteId,
  NotificationEventId,
} from '@power-budget/core';
import type {
  User,
  NewUser,
  Household,
  NewHousehold,
  HouseholdMembership,
  HouseholdMember,
  HouseholdInvite,
  NewHouseholdInvite,
  AcceptInviteCommand,
  AcceptInviteOutcome,
  LocaleCode,
  TotpSecret,
  NewUserRegistration,
  NewVerification,
} from './entities.js';

export interface HouseholdScope {
  readonly householdId: HouseholdId;
}

export interface UserRepository {
  findById(id: UserId): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  create(user: NewUser): Promise<User>;
  updateLocalePreference(id: UserId, locale: LocaleCode): Promise<void>;
  /**
   * The real owner of the address proved it (magic link or Google) while the account was
   * still unverified, so whoever registered it is not trusted (AUTH-002, pre-hijack): in one
   * transaction clears the password, deletes the TOTP secret and the open verification tokens,
   * stamps `emailVerifiedAt` and gives the user a household if it has none.
   * False when the account was already verified (nothing changed).
   */
  claimUnverifiedAccount(id: UserId, at: Date, household: NewHousehold): Promise<boolean>;
}

export interface HouseholdRepository {
  findById(id: HouseholdId): Promise<Household | null>;
  create(household: NewHousehold): Promise<Household>;
  addMember(
    householdId: HouseholdId,
    userId: UserId,
    role: 'owner' | 'member',
  ): Promise<HouseholdMembership>;
  findMembership(householdId: HouseholdId, userId: UserId): Promise<HouseholdMembership | null>;
  findByUserId(userId: UserId): Promise<Household | null>;
  countMembers(householdId: HouseholdId): Promise<number>;
  /** The members in join order, with their email and display name. */
  listMembers(householdId: HouseholdId): Promise<HouseholdMember[]>;
  scheduleDelete(id: HouseholdId, scheduledFor: Date): Promise<void>;
}

export interface UserRegistrationRepository {
  /**
   * Inserts the user, the household and owner membership (when given) and the verification
   * token with its queued email (when given) in one transaction: all or nothing (CLN-033,
   * AUTH-002). Throws EmailAlreadyRegisteredError when the email is taken, also when a
   * concurrent registration took it first. Returns the queued outbox row, to be scheduled.
   */
  register(registration: NewUserRegistration): Promise<NotificationEventId | null>;
}

/** What one purge removed (CLN-022). */
export interface HouseholdPurgeResult {
  readonly householdId: HouseholdId;
  /** Former members with no remaining household, whose account was deleted too. */
  readonly deletedUserIds: readonly UserId[];
}

/** GDPR hard delete of households whose grace period has passed (runs in the worker only). */
export interface HouseholdPurgeRepository {
  /** Households whose `delete_scheduled_at` is at or before `now`, oldest first, minus `excludeIds`. */
  findDueHouseholdIds(
    now: Date,
    limit: number,
    excludeIds: readonly HouseholdId[],
  ): Promise<HouseholdId[]>;
  /**
   * Deletes the household's data, memberships and the household in one transaction, then the
   * accounts of former members left without a household. Returns null when the household is
   * gone or no longer due (deletion cancelled meanwhile).
   */
  purge(householdId: HouseholdId, now: Date): Promise<HouseholdPurgeResult | null>;
}

export interface PasswordHashing {
  hash(plain: string): Promise<string>;
  verify(plain: string, hash: string): Promise<boolean>;
  needsRehash(hash: string): boolean;
}

export interface TotpVerifier {
  generateSecret(label: string): { secret: string; otpauthUri: string };
  /**
   * Checks `code` against the plaintext `secret`. Returns the matched TOTP time
   * step, or null when the code is wrong or its step is not after `afterTimeStep`
   * (replay protection, audit M9).
   */
  verify(secret: string, code: string, afterTimeStep: number | null): number | null;
}

/** The claims of a Google ID token whose signature, issuer, audience and expiry were checked. */
export interface GoogleIdentity {
  /** Stable Google account id (`sub`). */
  readonly subject: string;
  readonly email: string;
  readonly emailVerified: boolean;
  /** The `hd` claim (Google Workspace domain); null for a consumer account. */
  readonly hostedDomain: string | null;
  /** The `nonce` claim; null when the token carries none. */
  readonly nonce: string | null;
}

export interface GoogleIdentityVerifier {
  /** Throws InvalidCredentialsError for any token that is not a valid Google ID token for us. */
  verify(idToken: string): Promise<GoogleIdentity>;
}

/** One-time nonces the API hands out before a Google sign-in (replay protection). */
export interface GoogleNonceStore {
  issue(): Promise<string>;
  exists(nonce: string): Promise<boolean>;
  /** Atomic: of two concurrent calls with the same nonce only one gets true. */
  consume(nonce: string): Promise<boolean>;
}

export interface AuthMethodRepository {
  findUserIdByGoogleSubject(subject: string): Promise<UserId | null>;
  findGoogleSubjectOfUser(userId: UserId): Promise<string | null>;
  linkGoogle(userId: UserId, subject: string): Promise<void>;
}

export interface RefreshTokenStore {
  /** The token carries the user's session version; it dies when the user's version moves on. */
  issue(userId: UserId, sessionVersion: number, ttlSeconds: number): Promise<string>;
  /**
   * Atomic: of two concurrent rotations of the same token only one succeeds. The new token
   * keeps the old one's session version; the caller compares it with the user's current one.
   */
  rotate(
    oldToken: string,
  ): Promise<{ userId: UserId; sessionVersion: number; newToken: string } | null>;
  revoke(token: string): Promise<void>;
}

export interface TotpSecretRepository {
  findByUser(userId: UserId): Promise<TotpSecret | null>;
  /**
   * Upsert of a first (re-)enrolment: replaces the active secret and resets
   * verifiedAt, lastUsedTimeStep and pendingEncryptedSecret. Never used to
   * replace an enabled TOTP (that is savePending).
   */
  save(secret: TotpSecret): Promise<void>;
  /**
   * Stores `encryptedSecret` as the pending replacement of an enabled TOTP,
   * overwriting an earlier pending one. The active secret is not touched.
   */
  savePending(userId: UserId, encryptedSecret: EncryptedString): Promise<void>;
  /**
   * Atomically makes the pending secret the active one, if it still equals
   * `pendingSecret`: records `timeStep` as used, sets verifiedAt and
   * enrolledAt, and clears the pending secret. Returns false when the pending
   * secret was already promoted or replaced (for example by a concurrent request).
   */
  promotePending(
    userId: UserId,
    pendingSecret: EncryptedString,
    timeStep: number,
    verifiedAt: Date,
  ): Promise<boolean>;
  /**
   * Atomically records `timeStep` as used (and sets verifiedAt if still null).
   * Returns false when a step >= `timeStep` was already used, so a code can
   * never be accepted twice, not even by two concurrent requests.
   */
  claimTimeStep(userId: UserId, timeStep: number, verifiedAt: Date): Promise<boolean>;
  delete(userId: UserId): Promise<void>;
}

export interface HouseholdInviteRepository {
  /** Revokes the household's open invite (if any) and inserts this one, atomically. */
  replaceOpen(invite: NewHouseholdInvite, at: Date): Promise<HouseholdInvite>;
  findByTokenHash(tokenHash: string): Promise<HouseholdInvite | null>;
  /** An invite of this household, or null (an id of another household reads as missing). */
  findInHousehold(id: HouseholdInviteId, householdId: HouseholdId): Promise<HouseholdInvite | null>;
  /** Not accepted and not revoked (expired ones included, so they can be resent). */
  listOpen(householdId: HouseholdId): Promise<HouseholdInvite[]>;
  /** False when the invite is not open in this household. */
  revoke(id: HouseholdInviteId, householdId: HouseholdId, at: Date): Promise<boolean>;
  /** New token and expiry for an open invite (resend). Null when it is not open. */
  rotateToken(
    id: HouseholdInviteId,
    householdId: HouseholdId,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<HouseholdInvite | null>;
  acceptAndJoin(command: AcceptInviteCommand): Promise<AcceptInviteOutcome>;
}

export interface JwtAccessTokenIssuer {
  issue(payload: {
    userId: UserId;
    householdId: HouseholdId | null;
    sessionVersion: number;
  }): string;
}

export interface MagicLinkTokenRepository {
  save(token: { tokenHash: string; userId: UserId; expiresAt: Date }): Promise<void>;
  /** Reads a live token without consuming it. Null if expired, not found, or consumed. */
  find(tokenHash: string): Promise<{ userId: UserId } | null>;
  /**
   * Atomically deletes a live token and returns its user. Null if expired, not
   * found, or already consumed (of two concurrent calls only one gets the user).
   */
  consume(tokenHash: string): Promise<{ userId: UserId } | null>;
}

export interface EmailVerificationTokenRepository {
  /**
   * In one transaction replaces the user's open tokens with this one (only the newest link
   * works) and queues the email. Returns the queued outbox row, to be scheduled.
   */
  replaceForUser(
    userId: UserId,
    verification: NewVerification,
  ): Promise<NotificationEventId | null>;
  /** The user a live token belongs to, without spending it; null if expired, unknown or used. */
  find(tokenHash: string): Promise<{ userId: UserId } | null>;
  /**
   * In one transaction spends a live token, stamps the user verified and gives it a household
   * if it has none, so a failure leaves the link usable. Null if the token is expired,
   * unknown or already used.
   */
  consumeAndVerify(
    tokenHash: string,
    at: Date,
    household: NewHousehold,
  ): Promise<{ userId: UserId } | null>;
}

export interface Encryption {
  encrypt(plaintext: string, context?: string): Promise<EncryptedString>;
  decrypt(ciphertext: EncryptedString, context?: string): Promise<string>;
}

export interface AppConfigPort {
  get(key: 'APP_BASE_URL'): string;
}

export interface TotpStepUpStore {
  /** Records that userId just verified TOTP. TTL is enforced by the implementation. */
  stamp(userId: UserId): Promise<void>;
  /** Returns true if userId verified TOTP within the configured TTL window. */
  isRecent(userId: UserId): Promise<boolean>;
}

/** One fixed window of a FailedAttemptCounter (CLN-031). */
export interface AttemptWindow {
  /** Attempts in the current window, this one included. */
  readonly attempts: number;
  /** Seconds until the window ends and the count starts again. */
  readonly secondsLeft: number;
}

/**
 * Counts attempts per key in a fixed window that opens at the first attempt
 * (CLN-031, audit BE-BUGS-02). Shared by every API instance.
 */
export interface FailedAttemptCounter {
  /** Atomically adds one attempt; of concurrent calls each sees its own count. */
  increment(key: string, windowSeconds: number): Promise<AttemptWindow>;
  reset(key: string): Promise<void>;
}

export interface HouseholdExport {
  readonly id: HouseholdExportId;
  readonly householdId: HouseholdId;
  readonly requestedByUserId: UserId;
  readonly status: 'pending' | 'processing' | 'ready' | 'failed';
  readonly downloadUrl: string | null;
  readonly expiresAt: Date | null;
  readonly createdAt: Date;
}

export interface HouseholdExportRepository {
  create(input: {
    id: HouseholdExportId;
    householdId: HouseholdId;
    requestedByUserId: UserId;
  }): Promise<HouseholdExport>;
  updateStatus(
    id: HouseholdExportId,
    update: { status: 'processing' | 'ready' | 'failed'; downloadUrl?: string; expiresAt?: Date },
  ): Promise<void>;
  findById(id: HouseholdExportId): Promise<HouseholdExport | null>;
  findLatestByHousehold(householdId: HouseholdId): Promise<HouseholdExport | null>;
}

export interface HouseholdExportQueuePort {
  enqueue(payload: { exportId: HouseholdExportId; householdId: HouseholdId }): Promise<void>;
}
