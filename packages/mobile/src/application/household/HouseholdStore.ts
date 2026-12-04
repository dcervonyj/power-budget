import { makeAutoObservable, runInAction } from 'mobx';
import { readApiError } from '@power-budget/shared-app';
import type { HouseholdsApi, HttpClient, SecureTokenStore } from '@power-budget/shared-app';
import type {
  HouseholdInviteResponseDto,
  HouseholdMemberResponseDto,
  UserProfileDto,
} from '@power-budget/shared-app/contract';

/** A household has at most two members: you and your partner (same limit as web). */
export const HOUSEHOLD_MAX_MEMBERS = 2;

export type HouseholdLoadStatus = 'idle' | 'loading' | 'ready' | 'none' | 'error';

export type HouseholdInviteError =
  'household_full' | 'invite_self' | 'too_many_requests' | 'invalid_email' | 'failed';

/** The last invite action that went through, for a short confirmation. */
export type HouseholdInviteNotice = 'sent' | 'resent' | 'revoked';

/** Why an invite could not be accepted (API error codes, same set as web). */
export type JoinError =
  | 'missing_token'
  | 'email_mismatch'
  | 'invite_not_found'
  | 'invite_expired'
  | 'invite_already_used'
  | 'already_in_household'
  | 'household_full'
  | 'household_not_empty'
  | 'failed';

export type HouseholdMembersApi = Pick<
  HouseholdsApi,
  'members' | 'invites' | 'invite' | 'resendInvite' | 'revokeInvite' | 'acceptInvite'
>;
export type HouseholdProfileHttp = Pick<HttpClient, 'get'>;
/** The session owner: the access token is replaced there, against the refresh token current at write time. */
export interface HouseholdTokens extends Pick<SecureTokenStore, 'getRefreshToken'> {
  /** Resolves false (writing nothing) when the user is signed out. */
  setAccessToken(accessToken: string): Promise<boolean>;
}

const JOIN_ERRORS: readonly JoinError[] = [
  'email_mismatch',
  'invite_not_found',
  'invite_expired',
  'invite_already_used',
  'already_in_household',
  'household_full',
  'household_not_empty',
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_IN_LINK = /[?&]token=([^&#\s]+)/;

/**
 * The household screen: members, the owner's open invite (send, resend, revoke) and
 * accepting a partner's invite. Mirrors the web household page and accept-invite flow.
 */
export class HouseholdStore {
  status: HouseholdLoadStatus = 'idle';
  userId = '';
  members: HouseholdMemberResponseDto[] = [];
  invites: HouseholdInviteResponseDto[] = [];
  inviteBusy = false;
  inviteError: HouseholdInviteError | null = null;
  inviteNotice: HouseholdInviteNotice | null = null;
  joinBusy = false;
  joinError: JoinError | null = null;
  joined = false;

  /** Bumped when the session ends, so a late answer for the previous user is dropped. */
  private session = 0;

  constructor(
    private readonly households: HouseholdMembersApi,
    private readonly http: HouseholdProfileHttp,
    private readonly tokens: HouseholdTokens,
  ) {
    makeAutoObservable<HouseholdStore, 'households' | 'http' | 'tokens' | 'session'>(this, {
      households: false,
      http: false,
      tokens: false,
      session: false,
    });
  }

  get isOwner(): boolean {
    return this.members.some(this.isOwnMembershipAsOwner, this);
  }

  /** The owner may invite, or join, while the household has room. */
  get canInvite(): boolean {
    return this.isOwner && this.members.length < HOUSEHOLD_MAX_MEMBERS;
  }

  get full(): boolean {
    return this.members.length >= HOUSEHOLD_MAX_MEMBERS;
  }

  async load(): Promise<void> {
    const session = this.session;
    runInAction(() => {
      this.status = 'loading';
    });
    try {
      const profile = (await this.http.get<UserProfileDto>('/users/me')).data;
      if (profile.householdId === null) {
        this.applyNone(session);

        return;
      }
      const members = await this.households.members();
      const invites = this.ownsOf(profile.id, members) ? await this.households.invites() : [];
      this.applyLoaded(session, profile.id, members, invites);
    } catch {
      this.applyFailed(session);
    }
  }

  async sendInvite(email: string): Promise<void> {
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      runInAction(() => {
        this.inviteError = 'invalid_email';
        this.inviteNotice = null;
      });

      return;
    }
    await this.runInviteAction(() => this.households.invite(address), 'sent');
  }

  async resendInvite(inviteId: string): Promise<void> {
    await this.runInviteAction(() => this.households.resendInvite(inviteId), 'resent');
  }

  async revokeInvite(inviteId: string): Promise<void> {
    await this.runInviteAction(() => this.households.revokeInvite(inviteId), 'revoked');
  }

  /** Accepts an invite given as the emailed link or the bare token. */
  async join(linkOrToken: string): Promise<void> {
    const token = tokenOf(linkOrToken);
    const session = this.session;
    if (token === '' || token === null) {
      runInAction(() => {
        this.joinError = token === '' ? 'missing_token' : 'invite_not_found';
      });

      return;
    }
    runInAction(() => {
      this.joinBusy = true;
      this.joinError = null;
      this.joined = false;
    });
    try {
      // Read before joining: the join cannot be undone, so a missing session must stop it first.
      if (this.tokens.getRefreshToken() === null) {
        this.applyJoinFailed(session, 'failed');

        return;
      }
      const result = await this.households.acceptInvite(token);
      if (session !== this.session) {
        // Signed out or switched account while waiting: never write tokens for the old session.
        return;
      }
      const stored = await this.tokens.setAccessToken(result.accessToken);
      if (!stored) {
        // The session owner refused: the user signed out meanwhile, so nothing is shown as joined.
        this.applyJoinFailed(session, 'failed');

        return;
      }
      if (!this.applyJoined(session)) {
        return;
      }
      await this.load();
    } catch (err) {
      this.applyJoinFailed(session, classifyJoinError(err));
    }
  }

  /** Sign-out or session end: nothing of the previous user's household stays. */
  resetSession(): void {
    this.session += 1;
    this.status = 'idle';
    this.userId = '';
    this.members = [];
    this.invites = [];
    this.inviteBusy = false;
    this.inviteError = null;
    this.inviteNotice = null;
    this.joinBusy = false;
    this.joinError = null;
    this.joined = false;
  }

  /** Every invite action ends with the open invite re-read from the API. */
  private async runInviteAction(
    action: () => Promise<unknown>,
    notice: HouseholdInviteNotice,
  ): Promise<void> {
    const session = this.session;
    runInAction(() => {
      this.inviteBusy = true;
      this.inviteError = null;
      this.inviteNotice = null;
    });
    try {
      await action();
      const invites = await this.households.invites();
      runInAction(() => {
        if (session === this.session) {
          this.invites = invites;
          this.inviteNotice = notice;
          this.inviteBusy = false;
        }
      });
    } catch (err) {
      runInAction(() => {
        if (session === this.session) {
          this.inviteError = classifyInviteError(err);
          this.inviteBusy = false;
        }
      });
    }
  }

  private applyNone(session: number): void {
    runInAction(() => {
      if (session === this.session) {
        this.members = [];
        this.invites = [];
        this.status = 'none';
      }
    });
  }

  private applyLoaded(
    session: number,
    userId: string,
    members: HouseholdMemberResponseDto[],
    invites: HouseholdInviteResponseDto[],
  ): void {
    runInAction(() => {
      if (session === this.session) {
        this.userId = userId;
        this.members = members;
        this.invites = invites;
        this.status = 'ready';
      }
    });
  }

  private applyFailed(session: number): void {
    runInAction(() => {
      if (session === this.session) {
        this.status = 'error';
      }
    });
  }

  /** False when the session ended while the tokens were being stored: nothing lands for the old user. */
  private applyJoined(session: number): boolean {
    if (session !== this.session) {
      return false;
    }
    runInAction(() => {
      this.joinBusy = false;
      this.joined = true;
    });

    return true;
  }

  private applyJoinFailed(session: number, error: JoinError): void {
    runInAction(() => {
      if (session === this.session) {
        this.joinError = error;
        this.joinBusy = false;
      }
    });
  }

  private ownsOf(userId: string, members: readonly HouseholdMemberResponseDto[]): boolean {
    return members.some((member) => member.userId === userId && member.role === 'owner');
  }

  private isOwnMembershipAsOwner(member: HouseholdMemberResponseDto): boolean {
    return member.userId === this.userId && member.role === 'owner';
  }
}

/** The emailed link carries `?token=`; a pasted bare token is taken as it is; null when the link is broken. */
function tokenOf(linkOrToken: string): string | null {
  const value = linkOrToken.trim();
  const match = TOKEN_IN_LINK.exec(value);
  if (match === null) {
    return value;
  }
  try {
    return decodeURIComponent(match[1] ?? '');
  } catch {
    // Malformed percent encoding: not a token any invite could carry.
    return null;
  }
}

function classifyInviteError(err: unknown): HouseholdInviteError {
  const { status, code } = readApiError(err);
  switch (code) {
    case 'household_full':
      return 'household_full';
    case 'invite_self':
      return 'invite_self';
    case 'too_many_requests':
      return 'too_many_requests';
    default:
      return status === 400 ? 'invalid_email' : 'failed';
  }
}

function classifyJoinError(err: unknown): JoinError {
  const { code } = readApiError(err);

  return JOIN_ERRORS.find((known) => known === code) ?? 'failed';
}
