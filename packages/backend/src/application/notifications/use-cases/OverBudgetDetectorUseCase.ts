import type { HouseholdId, PlanId, PlannedItemId, UserId } from '@power-budget/core';
import {
  OVER_BUDGET_EXCEEDED_PERCENT,
  type NotificationKind,
  type OverBudgetPayload,
} from '../../../domain/notifications/entities.js';
import type { EnqueueNotificationUseCase } from './EnqueueNotificationUseCase.js';

export interface OverBudgetInput {
  readonly recipientUserId: UserId;
  readonly householdId: HouseholdId;
  readonly planId: PlanId;
  readonly plannedItemId: PlannedItemId;
  readonly threshold: number;
  /** How often the planned amount changed so far (REQ-003C); 0 for an amount never edited. */
  readonly episode: number;
  readonly categoryName: string;
  readonly planName: string;
  readonly actualAmountFormatted: string;
  readonly plannedAmountFormatted: string;
  readonly currency: string;
  readonly recipientName: string;
}

/**
 * Queues the email for one threshold crossed by one planned item. The dedupe key holds the
 * plan (so a new period re-arms), the item, the threshold and the amount episode: each
 * threshold is sent once per recipient and planned amount, however often the actuals change
 * afterwards. Episode 0 keeps the key written before REQ-003C, so rows queued or sent by the
 * older code still count.
 *
 * The amounts in the input were read some time before this call. The outbox therefore writes
 * the row only while the item still has `episode`, under a lock that an edit of the planned
 * amount waits for: an email about an amount is never queued after that amount was replaced.
 */
export class OverBudgetDetectorUseCase {
  constructor(private readonly enqueueNotification: EnqueueNotificationUseCase) {}

  async execute(input: OverBudgetInput): Promise<void> {
    const payload: OverBudgetPayload = {
      name: input.recipientName,
      category: input.categoryName,
      amount: input.actualAmountFormatted,
      planned: input.plannedAmountFormatted,
      percent: input.threshold,
      planName: input.planName,
      currency: input.currency,
    };

    await this.enqueueNotification.executeForEpisode(
      {
        recipientUserId: input.recipientUserId,
        householdId: input.householdId,
        kind: this.kindOf(input.threshold),
        dedupeKey: this.dedupeKeyOf(input),
        payload: { ...payload },
      },
      {
        plannedItemId: input.plannedItemId,
        householdId: input.householdId,
        episode: input.episode,
      },
    );
  }

  private dedupeKeyOf(input: OverBudgetInput): string {
    const base = `${input.planId}:${input.plannedItemId}:${input.threshold}`;

    return input.episode === 0 ? base : `${base}:${input.episode}`;
  }

  private kindOf(threshold: number): NotificationKind {
    return threshold >= OVER_BUDGET_EXCEEDED_PERCENT ? 'over_budget' : 'over_budget_warning';
  }
}
