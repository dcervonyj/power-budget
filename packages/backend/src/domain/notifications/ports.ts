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
import type { NotificationFailureReason } from './email-failure.js';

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
  markFailed(reason: NotificationFailureReason): Promise<void>;
}

/**
 * The one way to write a notification: inserts the outbox row (a repeated dedupe
 * key is a no-op) and schedules its delivery right away. A scheduling failure
 * never fails the call: the outbox relay cron picks the row up.
 */
export interface NotificationOutbox {
  enqueue(notification: NewNotificationOutbox): Promise<void>;
  /**
   * `enqueue` for an over-budget email, serialised with edits of the planned amount
   * (REQ-003C): the row is written only while the planned item still has `current.episode`,
   * and an edit of that amount waits until the row is committed. Returns false, writing
   * nothing, when the amount changed in the meantime or the item is gone.
   */
  enqueueForEpisode(
    notification: NewNotificationOutbox,
    current: OverBudgetEpisodeRef,
  ): Promise<boolean>;
  enqueueToAddress(notification: NewAddressNotification): Promise<void>;
}

/** What an evaluation holds the household row for: the plan whose rows a lost lock discards. */
export interface ShareScope {
  readonly householdId: HouseholdId;
  readonly planId: PlanId;
}

export interface NotificationRepository {
  findById(id: NotificationEventId): Promise<NotificationOutboxRow | null>;
  findPendingBatch(limit: number): Promise<NotificationOutboxRow[]>;
  /** See the per-household notification lock: the dispatcher, the over-budget check and the personal toggle take it. */
  withHouseholdLock<T>(
    householdId: HouseholdId,
    work: (assertHeld: () => void) => Promise<T>,
  ): Promise<T>;
  /**
   * Runs `work` while holding the household row FOR SHARE on a dedicated connection (no pooled
   * connection is held): a personal toggle (FOR UPDATE) waits for it, and work that starts after
   * the toggle committed reads the new flag. `assertHeld` rejects once that connection is lost
   * (a toggle may then have committed): call it before every enqueue. On a loss the rows of the
   * plan queued since the start are discarded and `work` runs again under a fresh lock.
   */
  withHouseholdShare<T>(
    scope: ShareScope,
    work: (assertHeld: () => Promise<void>) => Promise<T>,
  ): Promise<T>;
  /**
   * Final pre-send check for a household over-budget row: still pending (a personal toggle deletes
   * the queued rows). Reads under FOR SHARE on the household row, one short pooled transaction.
   */
  isStillQueued(householdId: HouseholdId, id: NotificationEventId): Promise<boolean>;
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

/**
 * Rejects with EmailSendError when the provider answered with an error, so the
 * dispatcher can tell a permanent refusal from a transient one (classifyEmailFailure).
 */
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
 * Re-checks planned items against the household's over-budget thresholds after their actuals
 * or their planned amount changed, and queues the emails. Never throws: a failed check must
 * not fail the change that triggered it (a changed amount stays pending and is retried).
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

/** Where one planned item stands in its over-budget email episodes (REQ-003C). */
/** One planned amount of one planned item: the amount an over-budget email is about. */
export interface OverBudgetEpisodeRef {
  readonly plannedItemId: PlannedItemId;
  readonly householdId: HouseholdId;
  readonly episode: number;
}

export interface OverBudgetEpisode {
  readonly plannedItemId: PlannedItemId;
  /** Counts the changes of the planned amount; 0 until the first change. */
  readonly episode: number;
  /** True while the amount of this episode was not checked yet. */
  readonly pending: boolean;
}

export interface PendingOverBudgetPlan {
  readonly planId: PlanId;
  readonly householdId: HouseholdId;
}

/**
 * The over-budget episode of each planned item (REQ-003C). The planned-item write bumps the
 * episode and sets the pending mark in the statement that changes the amount; this port reads
 * them and clears the mark.
 */
export interface OverBudgetEpisodeRepository {
  listByPlan(
    planId: PlanId,
    scope: { readonly householdId: HouseholdId },
  ): Promise<OverBudgetEpisode[]>;
  /** Clears the pending mark, unless the amount changed again since `episode` was read. */
  markEvaluated(
    plannedItemId: PlannedItemId,
    episode: number,
    scope: { readonly householdId: HouseholdId },
  ): Promise<void>;
  /** Unarchived plans with an amount change not checked yet, by id after `after` (keyset paging). */
  findPendingPlans(limit: number, after: PlanId | null): Promise<PendingOverBudgetPlan[]>;
}
