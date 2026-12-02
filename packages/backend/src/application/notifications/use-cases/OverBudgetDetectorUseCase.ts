import type { HouseholdId, PlanId, PlannedItemId, UserId } from '@power-budget/core';
import {
  OVER_BUDGET_EXCEEDED_PERCENT,
  type NotificationKind,
  type OverBudgetPayload,
} from '../../../domain/notifications/entities.js';
import type { EnqueueNotificationUseCase } from './EnqueueNotificationUseCase.js';

export type OverBudgetThreshold = 80 | 100;

export interface OverBudgetInput {
  readonly recipientUserId: UserId;
  readonly householdId: HouseholdId;
  readonly planId: PlanId;
  readonly plannedItemId: PlannedItemId;
  readonly threshold: OverBudgetThreshold;
  readonly categoryName: string;
  readonly planName: string;
  readonly actualAmountFormatted: string;
  readonly plannedAmountFormatted: string;
  readonly currency: string;
  readonly recipientName: string;
}

/**
 * Queues the email for one threshold crossed by one planned item. The dedupe key holds the
 * plan (so a new period re-arms), the item and the threshold: each threshold is sent once
 * per recipient, however often the actuals change afterwards.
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

    await this.enqueueNotification.execute({
      recipientUserId: input.recipientUserId,
      householdId: input.householdId,
      kind: this.kindOf(input.threshold),
      dedupeKey: `${input.planId}:${input.plannedItemId}:${input.threshold}`,
      payload: { ...payload },
    });
  }

  private kindOf(threshold: OverBudgetThreshold): NotificationKind {
    return threshold >= OVER_BUDGET_EXCEEDED_PERCENT ? 'over_budget' : 'over_budget_warning';
  }
}
