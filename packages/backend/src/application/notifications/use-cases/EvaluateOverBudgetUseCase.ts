import {
  IsoDate,
  formatMoneyInput,
  type HouseholdId,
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
import type { PlanActualsReader, PlanRepository } from '../../../domain/plans/ports.js';
import type { Clock } from '../../../domain/shared/ports.js';
import type {
  OverBudgetDetectorUseCase,
  OverBudgetThreshold,
} from './OverBudgetDetectorUseCase.js';

/**
 * Called after the actuals of a plan changed (transaction mapped, sync import, planned
 * amount edited). Each expense item at or above 80 % of its planned amount queues the
 * highest threshold it has reached; the outbox dedupe key keeps repeats out.
 * Household plans notify every member, personal plans their owner.
 */
export class EvaluateOverBudgetUseCase implements OverBudgetEvaluator {
  constructor(
    private readonly planRepo: PlanRepository,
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

  async evaluateActivePlans(input: {
    readonly householdId: HouseholdId;
    readonly userId: HouseholdMemberRow['userId'];
  }): Promise<void> {
    try {
      const day = IsoDate.of(this.clock.now().toISOString().slice(0, 10));
      const plans = await this.planRepo.list({
        householdId: input.householdId,
        viewerUserId: input.userId,
        status: 'active',
        overlapping: { start: day, end: day },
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
      const threshold = this.thresholdOf(line);
      if (threshold !== null) {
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

  /** The highest threshold the item has reached, or null below 80 % (or without a planned amount). */
  private thresholdOf(line: PlannedItemActuals): OverBudgetThreshold | null {
    const planned = line.planned.amountMinor;
    if (planned <= 0n) {
      return null;
    }
    const scaled = line.actual.amountMinor * 100n;
    if (scaled >= planned * BigInt(OVER_BUDGET_EXCEEDED_PERCENT)) {
      return OVER_BUDGET_EXCEEDED_PERCENT;
    }

    return scaled >= planned * BigInt(OVER_BUDGET_WARNING_PERCENT)
      ? OVER_BUDGET_WARNING_PERCENT
      : null;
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
