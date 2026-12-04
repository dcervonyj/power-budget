import { errorType } from '../../../domain/observability/error-types.js';
import type { LogEvent } from '../../../domain/observability/log-events.js';
import {
  IsoDate,
  formatMoneyInput,
  type HouseholdId,
  type PlannedItemId,
  type PlannedItemActuals,
} from '@power-budget/core';
import { type HouseholdMemberRow } from '../../../domain/notifications/entities.js';
import type {
  NotificationRepository,
  OverBudgetEpisode,
  OverBudgetEpisodeRepository,
  OverBudgetEvaluator,
  OverBudgetThresholdRepository,
} from '../../../domain/notifications/ports.js';
import type { CategoryRepository } from '../../../domain/categories/ports.js';
import type { Plan } from '../../../domain/plans/entities.js';
import type {
  PlanActualsReader,
  PlanRepository,
  PlannedItemRepository,
} from '../../../domain/plans/ports.js';
import type { Clock } from '../../../domain/shared/ports.js';
import type { OverBudgetDetectorUseCase } from './OverBudgetDetectorUseCase.js';

/**
 * Called after the actuals of a plan changed (transaction mapped, sync import, planned
 * amount edited). Each expense item queues every threshold of the household
 * (default 80 % and 100 %) it has reached; the outbox dedupe key keeps repeats out.
 * Household plans notify every member, personal plans their owner.
 *
 * REQ-003C: the dedupe key also holds the item's amount episode, so a changed planned amount
 * sends the levels it has reached once more. The episode is read before and after the
 * actuals: an item whose amount changed in between is skipped (its change left a pending
 * mark, so it is checked again), which keeps an old amount from going out under the new
 * episode and the new amount from going out twice.
 */
export class EvaluateOverBudgetUseCase implements OverBudgetEvaluator {
  constructor(
    private readonly planRepo: PlanRepository,
    private readonly plannedItems: PlannedItemRepository,
    private readonly actuals: PlanActualsReader,
    private readonly categories: CategoryRepository,
    private readonly notificationRepo: NotificationRepository,
    private readonly thresholdRepo: OverBudgetThresholdRepository,
    private readonly episodes: OverBudgetEpisodeRepository,
    private readonly detector: OverBudgetDetectorUseCase,
    private readonly clock: Clock,
    private readonly logError: (entry: LogEvent) => void,
  ) {}

  async evaluatePlan(input: {
    readonly planId: Plan['id'];
    readonly householdId: HouseholdId;
  }): Promise<void> {
    try {
      await this.checkPlanById(input);
    } catch (err) {
      this.logError(this.failure(err, { planId: input.planId }));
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
      this.logError(this.failure(err, {}));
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
      this.logError(this.failure(err, { userId: input.userId }));
    }
  }

  async evaluateHousehold(input: { readonly householdId: HouseholdId }): Promise<boolean> {
    try {
      const members = await this.notificationRepo.listMembersOfHousehold(input.householdId);
      const planIds = new Set<Plan['id']>();
      for (const member of members) {
        const plans = await this.planRepo.list({
          householdId: input.householdId,
          viewerUserId: member.userId,
          status: 'active',
        });
        for (const plan of plans) {
          planIds.add(plan.id);
        }
      }
      for (const planId of planIds) {
        await this.checkPlanById({ planId, householdId: input.householdId });
      }

      return true;
    } catch (err) {
      this.logError(this.failure(err, { householdId: input.householdId }));

      return false;
    }
  }

  private async checkPlanById(input: {
    readonly planId: Plan['id'];
    readonly householdId: HouseholdId;
  }): Promise<void> {
    const plan = await this.planRepo.findById(input.planId, { householdId: input.householdId });
    if (plan !== null) {
      await this.check(plan);
    }
  }

  private async check(plan: Plan): Promise<void> {
    if (plan.archivedAt !== null) {
      return;
    }
    // The household row held FOR SHARE is what makes the check correct (no advisory lock: a check
    // may be nested in an edit that is itself being checked). The personal-account toggle
    // (FOR UPDATE) waits for it, so the flag and the amounts read inside it are current and every
    // row queued inside it is discarded by a later toggle: no stale email survives.
    await this.checkWithSettings(plan);
  }

  private async checkWithSettings(plan: Plan): Promise<void> {
    // Settings and recipients do not depend on the personal flag: read before taking the row lock.
    const thresholds = await this.thresholdRepo.find(plan.householdId);
    if (thresholds.length === 0) {
      return;
    }
    const recipients = await this.recipientsOf(plan);
    await this.notificationRepo.withHouseholdShare(
      { householdId: plan.householdId, planId: plan.id },
      (assertHeld) => this.checkShared(plan, thresholds, recipients, assertHeld),
    );
  }

  private async checkShared(
    plan: Plan,
    thresholds: readonly number[],
    recipients: readonly HouseholdMemberRow[],
    assertHeld: () => Promise<void>,
  ): Promise<void> {
    const scope = { householdId: plan.householdId };
    const before = await this.episodes.listByPlan(plan.id, scope);
    const view = await this.actuals.read(plan, this.clock.now());
    const settled = this.settledOf(before, await this.episodes.listByPlan(plan.id, scope));
    // An edit can still land after the second episode read. The detector passes the episode
    // to the outbox, which writes a row only while the item still has it and holds a lock
    // an edit waits for: an older amount is never queued after a newer one was checked.
    for (const line of view.expenseLines) {
      const episode = settled.get(line.plannedItemId);
      if (episode === undefined) {
        continue;
      }
      for (const threshold of this.thresholdsOf(line, thresholds)) {
        // A lost row lock means a toggle may have committed: never enqueue an amount read before it.
        await assertHeld();
        await this.notify(plan, line, threshold, episode.episode, recipients);
      }
    }
    for (const episode of settled.values()) {
      if (episode.pending) {
        await this.episodes.markEvaluated(episode.plannedItemId, episode.episode, scope);
      }
    }
  }

  /** The items whose amount episode was the same before and after the actuals were read. */
  private settledOf(
    before: readonly OverBudgetEpisode[],
    after: readonly OverBudgetEpisode[],
  ): Map<PlannedItemId, OverBudgetEpisode> {
    const earlier = new Map<PlannedItemId, number>();
    for (const item of before) {
      earlier.set(item.plannedItemId, item.episode);
    }
    const settled = new Map<PlannedItemId, OverBudgetEpisode>();
    for (const item of after) {
      if (earlier.get(item.plannedItemId) === item.episode) {
        settled.set(item.plannedItemId, item);
      }
    }

    return settled;
  }

  private async notify(
    plan: Plan,
    line: PlannedItemActuals,
    threshold: number,
    episode: number,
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
        episode,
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
   * Every household threshold the item has reached, lowest first: a jump straight past two
   * levels queues both alerts. The dedupe key holds the level, so a level sent before a
   * settings change is not sent again and a newly added, already crossed level is sent once.
   */
  private thresholdsOf(line: PlannedItemActuals, thresholds: readonly number[]): number[] {
    const planned = line.planned.amountMinor;
    if (planned <= 0n) {
      return [];
    }
    const scaled = line.actual.amountMinor * 100n;

    return thresholds.filter((percent) => scaled >= planned * BigInt(percent));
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

  private failure(err: unknown, ids: Readonly<Record<string, string>>): LogEvent {
    return { event: 'over_budget_check_failed', errType: errorType(err), ...ids };
  }
}
