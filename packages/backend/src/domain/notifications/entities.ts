import type {
  BankConnectionId,
  NotificationEventId,
  HouseholdId,
  IsoDate,
  Money,
  UserId,
} from '@power-budget/core';
import type { LocaleCode } from '../auth/entities.js';

export type NotificationKind =
  | 'over_budget_warning'
  | 'over_budget'
  | 'weekly_digest'
  | 'reconnect_reminder'
  | 'sync_missed'
  | 'magic_link'
  | 'email_verification'
  | 'household_invite';

/**
 * Payload keys that carry a secret (a sign-in link or its raw token). They are
 * removed from the outbox row once the notification is sent or given up on.
 */
export const SECRET_PAYLOAD_KEYS: readonly string[] = ['link', 'token'];

/** Sends per outbox row before it is marked failed for good. */
export const MAX_DISPATCH_ATTEMPTS = 5;

export interface NotificationOutboxRow {
  readonly id: NotificationEventId;
  readonly householdId: HouseholdId | null;
  /** Null for an address-only recipient (an invitee without an account). */
  readonly recipientUserId: UserId | null;
  /** Set when recipientUserId is null. */
  readonly recipientEmail: string | null;
  readonly recipientLocale: string | null;
  readonly kind: NotificationKind;
  readonly dedupeKey: string;
  readonly payload: Record<string, unknown>;
  readonly createdAt: Date;
  readonly sentAt: Date | null;
  readonly failedAt: Date | null;
  readonly attempts: number;
}

/** A notification for a user with an account. The outbox assigns the id. */
export interface NewNotificationOutbox {
  readonly householdId?: HouseholdId | null;
  readonly recipientUserId: UserId;
  readonly kind: NotificationKind;
  readonly dedupeKey: string;
  readonly payload: Record<string, unknown>;
}

/** A notification for an address without an account (an invitee who has not registered yet). */
export interface NewAddressNotification {
  readonly householdId: HouseholdId;
  readonly email: string;
  readonly locale: LocaleCode;
  readonly kind: NotificationKind;
  readonly dedupeKey: string;
  readonly payload: Record<string, unknown>;
}

/** Percent of a planned item's amount at which an over-budget email is sent (PRODUCT §4.10). */
export const OVER_BUDGET_WARNING_PERCENT = 80;
export const OVER_BUDGET_EXCEEDED_PERCENT = 100;

/** `over_budget_warning` is sent at 80 %, `over_budget` at 100 % (the email text says "exceeded"). */
export interface OverBudgetPayload {
  readonly name: string;
  readonly category: string;
  /** Spent so far, major units ("1234.50"). */
  readonly amount: string;
  readonly planned: string;
  readonly percent: number;
  readonly planName: string;
  readonly currency: string;
}

export interface WeeklyDigestPayload {
  readonly name: string;
  readonly planName: string;
  readonly totalSpent: string;
  readonly totalPlanned: string;
  readonly currency: string;
  readonly periodStart: string;
  readonly periodEnd: string;
}

export interface MagicLinkPayload {
  readonly link: string;
}

/** `link` carries the raw invite token and is stripped once the email is sent. */
export interface HouseholdInvitePayload {
  readonly link: string;
  readonly inviterName: string;
  readonly householdName: string;
}

export interface ReconnectReminderPayload {
  readonly name: string;
  readonly connectionName: string;
  readonly daysUntilExpiry: number;
}

/** Sent to a connection's owner when it had no successful sync within the expected window (OPS-001). */
export interface SyncMissedPayload {
  readonly name: string;
  readonly connectionName: string;
  readonly windowHours: number;
}

export interface HouseholdMemberRow {
  readonly householdId: HouseholdId;
  readonly userId: UserId;
  readonly email: string;
  readonly displayName: string;
  readonly locale: string;
  readonly emailBouncing: boolean;
}

export interface ExpiringConnectionRow {
  readonly connectionId: BankConnectionId;
  readonly householdId: HouseholdId;
  readonly userId: UserId;
  readonly email: string;
  readonly displayName: string;
  readonly locale: string;
  readonly bankId: string;
  readonly expiresAt: Date;
  readonly emailBouncing: boolean;
}

/** An active connection without a successful sync since the asked instant. */
export interface StaleConnectionRow {
  readonly connectionId: BankConnectionId;
  readonly householdId: HouseholdId;
  readonly userId: UserId;
  readonly displayName: string;
  readonly provider: string;
  readonly bankId: string;
  /** When the last successful sync finished; null when the connection never synced. */
  readonly lastSuccessAt: Date | null;
  readonly emailBouncing: boolean;
}

/** The numbers a weekly digest shows: the recipient's active plan so far. */
export interface WeeklyDigestSummary {
  readonly planName: string;
  readonly totalSpent: Money;
  readonly totalPlanned: Money;
  readonly periodStart: IsoDate;
  readonly periodEnd: IsoDate;
}
