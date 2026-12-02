import {
  IsoDate,
  formatMoneyInput,
  type HouseholdId,
  type PlannedItemId,
  type PlannedItemActuals,
} from '@power-budget/core';
import {
  OVER_BUDGET_EXCEEDED_PERCENT,
  OVER_BUDGET_WARNING_PERCENT,
  type HouseholdMemberRow,
} from '../../../domain/notifications/entities.js';
import type {
  NotificationRepository,
  OverBudgetEvaluator,
} from '../../../domain/notifications/ports.js';
import type { CategoryRepository } from '../../../domain/categories/ports.js';
import type { Plan } from '../../../domain/plans/entities.js';
import type {
  PlanActualsReader,
  PlanRepository,
  PlannedItemRepository,
} from '../../../domain/plans/ports.js';
import type { Clock } from '../../../domain/shared/ports.js';
import type {
  OverBudgetDetectorUseCase,
  OverBudgetThreshold,
} from './OverBudgetDetectorUseCase.js';

/**
 * Called after the actuals of a plan changed (transaction mapped, sync import, planned
 * amount edited). Each expense item at or above 80 % of its planned amount queues every
 * threshold it has reached; the outbox dedupe key keeps repeats out.
 * Household plans notify every member, personal plans their owner.
 */
export class EvaluateOverBudgetUseCase implements OverBudgetEvaluator {
  constructor(
    private readonly planRepo: PlanRepository,
    private readonly plannedItems: PlannedItemRepository,
    private readonly actuals: PlanActualsReader,
    private readonly categories: CategoryRepository,
    private readonly notificationRepo: NotificationRepository,
    private readonly detector: OverBudgetDetectorUseCase,
    private readonly clock: Clock,
    private readonly logError: (message: string) => void,
  ) {}

  async evaluatePlan(input: {
    readonly planId: Plan['id'];
    readonly householdId: HouseholdId;
  }): Promise<void> {
    try {
      const plan = await this.planRepo.findById(input.planId, { householdId: input.householdId });
      if (plan !== null) {
        await this.check(plan);
      }
    } catch (err) {
      this.logError(`Over-budget check of plan ${input.planId} failed: ${this.messageOf(err)}`);
    }
  }

  async evaluatePlannedItems(input: {
    readonly householdId: HouseholdId;
    readonly plannedItemIds: readonly PlannedItemId[];
  }): Promise<void> {
    try {
      const planIds = await this.planIdsOf(input.plannedItemIds, input.householdId);
      for (const planId of planIds) {
        await this.evaluatePlan({ planId, householdId: input.householdId });
      }
    } catch (err) {
      this.logError(`Over-budget check of planned items failed: ${this.messageOf(err)}`);
    }
  }

  async evaluatePlansCoveringDates(input: {
    readonly householdId: HouseholdId;
    readonly userId: HouseholdMemberRow['userId'];
    readonly dates: readonly IsoDate[];
  }): Promise<void> {
    try {
      const sorted = [...input.dates].sort();
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      if (first === undefined || last === undefined) {
        return;
      }
      const plans = await this.planRepo.list({
        householdId: input.householdId,
        viewerUserId: input.userId,
        status: 'active',
        overlapping: { start: first, end: last },
      });
      for (const plan of plans) {
        await this.evaluatePlan({ planId: plan.id, householdId: plan.householdId });
      }
    } catch (err) {
      this.logError(`Over-budget check for user ${input.userId} failed: ${this.messageOf(err)}`);
    }
  }

  private async check(plan: Plan): Promise<void> {
    if (plan.archivedAt !== null) {
      return;
    }
    const view = await this.actuals.read(plan, this.clock.now());
    const recipients = await this.recipientsOf(plan);
    for (const line of view.expenseLines) {
      for (const threshold of this.thresholdsOf(line)) {
        await this.notify(plan, line, threshold, recipients);
      }
    }
  }

  private async notify(
    plan: Plan,
    line: PlannedItemActuals,
    threshold: OverBudgetThreshold,
    recipients: readonly HouseholdMemberRow[],
  ): Promise<void> {
    const category = await this.categories.findById(line.categoryId, {
      householdId: plan.householdId,
    });
    for (const member of recipients) {
      await this.detector.execute({
        recipientUserId: member.userId,
        householdId: plan.householdId,
        planId: plan.id,
        plannedItemId: line.plannedItemId,
        threshold,
        categoryName: category?.name ?? '',
        planName: plan.name,
        actualAmountFormatted: formatMoneyInput(line.actual.amountMinor, line.actual.currency),
        plannedAmountFormatted: formatMoneyInput(line.planned.amountMinor, line.planned.currency),
        currency: line.planned.currency,
        recipientName: member.displayName,
      });
    }
  }

  /**
   * Every threshold the item has reached, lowest first: a jump from below 80 % straight past
   * 100 % queues both alerts. Empty below 80 % (or without a planned amount).
   */
  private thresholdsOf(line: PlannedItemActuals): OverBudgetThreshold[] {
    const planned = line.planned.amountMinor;
    if (planned <= 0n) {
      return [];
    }
    const scaled = line.actual.amountMinor * 100n;
    const crossed: OverBudgetThreshold[] = [];
    if (scaled >= planned * BigInt(OVER_BUDGET_WARNING_PERCENT)) {
      crossed.push(OVER_BUDGET_WARNING_PERCENT);
    }
    if (scaled >= planned * BigInt(OVER_BUDGET_EXCEEDED_PERCENT)) {
      crossed.push(OVER_BUDGET_EXCEEDED_PERCENT);
    }

    return crossed;
  }

  private async planIdsOf(
    plannedItemIds: readonly PlannedItemId[],
    householdId: HouseholdId,
  ): Promise<Plan['id'][]> {
    const planIds = new Set<Plan['id']>();
    for (const id of new Set(plannedItemIds)) {
      const item = await this.plannedItems.findById(id, { householdId });
      if (item !== null) {
        planIds.add(item.planId);
      }
    }

    return [...planIds];
  }

  private async recipientsOf(plan: Plan): Promise<HouseholdMemberRow[]> {
    const members = await this.notificationRepo.listMembersOfHousehold(plan.householdId);
    const wanted =
      plan.type === 'household'
        ? members
        : members.filter((member) => member.userId === plan.ownerUserId);

    return wanted.filter((member) => !member.emailBouncing);
  }

  private messageOf(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
