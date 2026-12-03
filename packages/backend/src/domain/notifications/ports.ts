import type {
  NotificationEventId,
  HouseholdId,
  IsoDate,
  PlanId,
  PlannedItemId,
  UserId,
} from '@power-budget/core';
import type {
  ExpiringConnectionRow,
  HouseholdMemberRow,
  NewAddressNotification,
  NewNotificationOutbox,
  NotificationOutboxRow,
  WeeklyDigestSummary,
} from './entities.js';

/** The account a claimed row addresses, read in the claim transaction. */
export interface ClaimedRecipient {
  readonly email: string;
  readonly locale: string;
  readonly emailBouncing: boolean;
}

/**
 * A pending outbox row claimed by one dispatch attempt. `notification.attempts`
 * already counts the current attempt. The claim holds no connection: the row
 * lock is released when the claim commits, and each terminal mark is its own
 * short statement. Both marks strip the secret payload keys (SECRET_PAYLOAD_KEYS).
 */
export interface NotificationClaim {
  readonly notification: NotificationOutboxRow;
  /** The user behind `notification.recipientUserId`; null for an address-only row or a missing user. */
  readonly recipient: ClaimedRecipient | null;
  markSent(): Promise<void>;
  markFailed(): Promise<void>;
}

/**
 * The one way to write a notification: inserts the outbox row (a repeated dedupe
 * key is a no-op) and schedules its delivery right away. A scheduling failure
 * never fails the call: the outbox relay cron picks the row up.
 */
export interface NotificationOutbox {
  enqueue(notification: NewNotificationOutbox): Promise<void>;
  enqueueToAddress(notification: NewAddressNotification): Promise<void>;
}

export interface NotificationRepository {
  findById(id: NotificationEventId): Promise<NotificationOutboxRow | null>;
  findPendingBatch(limit: number): Promise<NotificationOutboxRow[]>;
  /** See {@link PendingOverBudgetEmails.withHouseholdLock}: the dispatcher holds it while it sends. */
  withHouseholdLock<T>(householdId: HouseholdId, work: () => Promise<T>): Promise<T>;
  /**
   * Claims a pending row (sent_at and failed_at unset) in one short transaction:
   * counts the attempt and reads the recipient, then commits. Returns null when
   * the row is no longer pending or another claim holds it at this instant. The
   * send happens outside any transaction; the provider idempotency key covers
   * two attempts that overlap.
   */
  claimForDispatch(id: NotificationEventId): Promise<NotificationClaim | null>;
  listAllHouseholdMembers(): Promise<HouseholdMemberRow[]>;
  listMembersOfHousehold(householdId: HouseholdId): Promise<HouseholdMemberRow[]>;
  findExpiringConnections(thresholdDate: Date): Promise<ExpiringConnectionRow[]>;
  setEmailBouncing(email: string): Promise<void>;
  findUserById(
    userId: UserId,
  ): Promise<{ email: string; displayName: string; locale: string; emailBouncing: boolean } | null>;
}

/**
 * Drops the over-budget emails of a household that are queued but not sent. Their text
 * carries amounts computed before the change that triggered the drop (ACC-001: marking an
 * account personal), so they must not reach the other members; the re-check queues new ones.
 */
export interface PendingOverBudgetEmails {
  /**
   * Runs `work` while one per-household lock is held (released when `work` settles, also on
   * failure). The dispatcher sends an over-budget email under it and the personal-account
   * toggle changes the flag and discards queued emails under it, so the two never interleave:
   * a toggle either waits for a send in flight, or the dispatcher finds the row discarded.
   */
  withHouseholdLock<T>(householdId: HouseholdId, work: () => Promise<T>): Promise<T>;
  discardForHousehold(householdId: HouseholdId): Promise<void>;
}

/** Schedules the delivery of one outbox row (BullMQ in production). */
export interface NotificationDispatchQueue {
  schedule(outboxId: NotificationEventId): Promise<void>;
}

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  /**
   * Same key on every retry of one notification, so the provider delivers it
   * once even when an earlier attempt was accepted but not acknowledged.
   */
  readonly idempotencyKey: string;
  readonly from?: string;
}

export interface EmailChannel {
  send(message: EmailMessage): Promise<void>;
}

export interface TemplateRenderer {
  render(kind: string, locale: string, variables: Record<string, string>): Promise<string>;
}

export interface WeeklyDigestSummaryReader {
  /** One digest run at `at`: each plan's numbers and the FX table are computed once per run. */
  startRun(at: Date): WeeklyDigestRun;
}

export interface WeeklyDigestRun {
  /** The recipient's active plan at the run time, or null when there is none. */
  read(member: {
    readonly householdId: HouseholdId;
    readonly userId: UserId;
  }): Promise<WeeklyDigestSummary | null>;
}

/**
 * Re-checks planned items against the 80 % and 100 % over-budget thresholds after
 * their actuals changed, and queues the emails. Never throws: a failed check must
 * not fail the change that triggered it.
 */
export interface OverBudgetEvaluator {
  evaluatePlan(input: {
    readonly planId: PlanId;
    readonly householdId: HouseholdId;
  }): Promise<void>;
  /** The plans that own these planned items (resolved from the items, deduplicated). */
  evaluatePlannedItems(input: {
    readonly householdId: HouseholdId;
    readonly plannedItemIds: readonly PlannedItemId[];
  }): Promise<void>;
  /**
   * The user's active plans (household plans and their own personal plans) whose period
   * overlaps the span of `dates`, e.g. the booking dates of an imported batch.
   */
  evaluatePlansCoveringDates(input: {
    readonly householdId: HouseholdId;
    readonly userId: UserId;
    readonly dates: readonly IsoDate[];
  }): Promise<void>;
  /** Every active plan of the household (household plans and each member's personal plans), e.g. after the thresholds changed.
   * Resolves true when every plan was checked, false when a lookup failed part-way (logged; the caller retries).
   */
  evaluateHousehold(input: { readonly householdId: HouseholdId }): Promise<boolean>;
}

/** The household's over-budget email thresholds, in percent of the planned amount (REQ-003B). */
export interface OverBudgetThresholdRepository {
  /** Ascending; the defaults (80, 100) until the owner saves others. Empty when the household is gone. */
  find(householdId: HouseholdId): Promise<number[]>;
  /**
   * Stores the list, marks the household's over-budget check as pending and bumps the save
   * version, in one write. Resolves the new version.
   */
  save(householdId: HouseholdId, thresholds: readonly number[]): Promise<number>;
  /** The save version now stored; 0 when the household is gone. */
  saveVersion(householdId: HouseholdId): Promise<number>;
  /** Clears the pending mark, unless a newer save happened since `version` was read. */
  markEvaluated(householdId: HouseholdId, version: number): Promise<void>;
  /** Households whose last save was not checked yet, by id after `after` (keyset paging). */
  findPendingEvaluation(limit: number, after: HouseholdId | null): Promise<HouseholdId[]>;
}
