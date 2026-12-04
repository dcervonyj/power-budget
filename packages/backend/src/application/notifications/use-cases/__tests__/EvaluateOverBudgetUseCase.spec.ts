import type { LogEvent } from '../../../../domain/observability/log-events.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMock, type DeepMocked } from '@golevelup/ts-vitest';
import {
  IsoDate,
  PlannedItemId,
  type PlanActualsView,
  type PlannedItemActuals,
} from '@power-budget/core';
import type { HouseholdMemberRow } from '../../../../domain/notifications/entities.js';
import type {
  NotificationRepository,
  OverBudgetEpisodeRepository,
  OverBudgetThresholdRepository,
} from '../../../../domain/notifications/ports.js';
import type { CategoryRepository } from '../../../../domain/categories/ports.js';
import type {
  PlanActualsReader,
  PlanRepository,
  PlannedItemRepository,
} from '../../../../domain/plans/ports.js';
import {
  CATEGORY,
  HH,
  ITEM,
  PARTNER,
  PLAN,
  USER,
  OTHER_PLAN,
  makeCategory,
  makeItem,
  makePlan,
} from '../../../../test/doubles/plans.js';
import { FixedClock } from '../../../../test/doubles/FixedClock.js';
import { EvaluateOverBudgetUseCase } from '../EvaluateOverBudgetUseCase.js';
import type { OverBudgetDetectorUseCase } from '../OverBudgetDetectorUseCase.js';

function line(plannedMinor: bigint, actualMinor: bigint): PlannedItemActuals {
  return {
    plannedItemId: ITEM,
    categoryId: CATEGORY,
    direction: 'expense',
    planned: { amountMinor: plannedMinor, currency: 'PLN' },
    actual: { amountMinor: actualMinor, currency: 'PLN' },
    remaining: { amountMinor: plannedMinor - actualMinor, currency: 'PLN' },
    progressBand: 'ok',
    unconvertedActual: [],
    unconvertedPlanned: null,
  };
}

function member(userId: typeof USER, name: string, emailBouncing = false): HouseholdMemberRow {
  return {
    householdId: HH,
    userId,
    email: `${name}@example.com`,
    displayName: name,
    locale: 'en',
    emailBouncing,
  };
}

describe('EvaluateOverBudgetUseCase', () => {
  let planRepo: DeepMocked<PlanRepository>;
  let plannedItems: DeepMocked<PlannedItemRepository>;
  let actuals: DeepMocked<PlanActualsReader>;
  let notificationRepo: DeepMocked<NotificationRepository>;
  let thresholdRepo: DeepMocked<OverBudgetThresholdRepository>;
  let episodes: DeepMocked<OverBudgetEpisodeRepository>;
  let detector: DeepMocked<OverBudgetDetectorUseCase>;
  let logError: ReturnType<typeof vi.fn<(entry: LogEvent) => void>>;
  let useCase: EvaluateOverBudgetUseCase;

  beforeEach(() => {
    planRepo = createMock<PlanRepository>();
    planRepo.findById.mockResolvedValue(makePlan());
    plannedItems = createMock<PlannedItemRepository>();
    actuals = createMock<PlanActualsReader>();
    const categories = createMock<CategoryRepository>();
    categories.findById.mockResolvedValue(makeCategory({ name: 'Groceries' }));
    notificationRepo = createMock<NotificationRepository>();
    notificationRepo.withHouseholdLock.mockImplementation((_householdId, work) =>
      work(() => undefined),
    );
    notificationRepo.withHouseholdShare.mockImplementation((_scope, work) =>
      work(() => Promise.resolve()),
    );
    notificationRepo.listMembersOfHousehold.mockResolvedValue([
      member(USER, 'Ann'),
      member(PARTNER, 'Bob'),
    ]);
    thresholdRepo = createMock<OverBudgetThresholdRepository>();
    thresholdRepo.find.mockResolvedValue([80, 100]);
    episodes = createMock<OverBudgetEpisodeRepository>();
    episodes.listByPlan.mockResolvedValue([{ plannedItemId: ITEM, episode: 0, pending: false }]);
    detector = createMock<OverBudgetDetectorUseCase>();
    logError = vi.fn<(entry: LogEvent) => void>();
    useCase = new EvaluateOverBudgetUseCase(
      planRepo,
      plannedItems,
      actuals,
      categories,
      notificationRepo,
      thresholdRepo,
      episodes,
      detector,
      new FixedClock('2026-10-21T10:00:00Z'),
      logError,
    );
  });

  function spend(plannedMinor: bigint, actualMinor: bigint): void {
    actuals.read.mockResolvedValue(
      createMock<PlanActualsView>({ expenseLines: [line(plannedMinor, actualMinor)] }),
    );
  }

  it.each([
    [79_99n, []],
    [80_00n, [80]],
    [99_99n, [80]],
    [100_00n, [80, 100]],
    [250_00n, [80, 100]],
  ])('with %s of 100.00 spent the thresholds crossed are %j', async (actualMinor, thresholds) => {
    spend(100_00n, actualMinor);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledTimes(thresholds.length * 2);
    for (const threshold of thresholds) {
      expect(detector.execute).toHaveBeenCalledWith(
        expect.objectContaining({ threshold, planId: PLAN, plannedItemId: ITEM }),
      );
    }
  });

  it.each([
    [[50, 150], 49_99n, []],
    [[50, 150], 50_00n, [50]],
    [[50, 150], 149_99n, [50]],
    [[50, 150], 150_00n, [50, 150]],
    [[100], 80_00n, []],
    [[100], 100_00n, [100]],
    [[10, 20, 30], 25_00n, [10, 20]],
    [[200], 200_00n, [200]],
  ])('household thresholds %j with %s spent queue %j', async (saved, actualMinor, expected) => {
    thresholdRepo.find.mockResolvedValue(saved);
    spend(100_00n, actualMinor);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledTimes(expected.length * 2);
    for (const threshold of expected) {
      expect(detector.execute).toHaveBeenCalledWith(
        expect.objectContaining({ threshold, plannedItemId: ITEM }),
      );
    }
    expect(thresholdRepo.find).toHaveBeenCalledWith(HH);
  });

  it('queues the same level again after a settings change: the dedupe key stays per level', async () => {
    spend(100_00n, 90_00n);
    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });
    thresholdRepo.find.mockResolvedValue([60, 80]);
    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    const levels = detector.execute.mock.calls.map(([input]) => input.threshold);
    // 80 is queued both times with the same (plan, item, 80) key, so the outbox keeps one;
    // the newly added 60 appears only after the change.
    expect(levels.filter((level) => level === 80)).toHaveLength(4);
    expect(levels.filter((level) => level === 60)).toHaveLength(2);
  });

  it('REQ-003C: queues with the amount episode and clears the pending mark for the episode it read', async () => {
    episodes.listByPlan.mockResolvedValue([{ plannedItemId: ITEM, episode: 3, pending: true }]);
    spend(100_00n, 80_00n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledTimes(2);
    expect(detector.execute).toHaveBeenCalledWith(
      expect.objectContaining({ threshold: 80, plannedItemId: ITEM, episode: 3 }),
    );
    expect(episodes.listByPlan).toHaveBeenCalledWith(PLAN, { householdId: HH });
    expect(episodes.markEvaluated.mock.calls).toEqual([[ITEM, 3, { householdId: HH }]]);
  });

  it('REQ-003C: clears the pending mark of a changed amount that is under every threshold', async () => {
    episodes.listByPlan.mockResolvedValue([{ plannedItemId: ITEM, episode: 1, pending: true }]);
    spend(100_00n, 10_00n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).not.toHaveBeenCalled();
    expect(episodes.markEvaluated.mock.calls).toEqual([[ITEM, 1, { householdId: HH }]]);
  });

  it('REQ-003C: leaves an item whose amount changed while the actuals were read: nothing queued, mark kept', async () => {
    episodes.listByPlan
      .mockResolvedValueOnce([{ plannedItemId: ITEM, episode: 1, pending: false }])
      .mockResolvedValueOnce([{ plannedItemId: ITEM, episode: 2, pending: true }]);
    spend(100_00n, 100_00n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).not.toHaveBeenCalled();
    expect(episodes.markEvaluated).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it('REQ-003C: keeps the pending mark when queueing fails, and does not touch a mark that is not set', async () => {
    episodes.listByPlan.mockResolvedValue([{ plannedItemId: ITEM, episode: 1, pending: true }]);
    spend(100_00n, 100_00n);
    detector.execute.mockRejectedValue(new Error('outbox down'));

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(episodes.markEvaluated).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith({
      event: 'over_budget_check_failed',
      errType: 'Error',
      planId: PLAN,
    });

    detector.execute.mockReset();
    episodes.listByPlan.mockResolvedValue([{ plannedItemId: ITEM, episode: 1, pending: false }]);
    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledTimes(4);
    expect(episodes.markEvaluated).not.toHaveBeenCalled();
  });

  it('queues nothing when the household has no thresholds', async () => {
    thresholdRepo.find.mockResolvedValue([]);
    spend(100_00n, 500_00n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).not.toHaveBeenCalled();
  });

  it('formats the amounts and names the category, plan and recipient', async () => {
    spend(100_00n, 85_50n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledWith({
      recipientUserId: USER,
      householdId: HH,
      planId: PLAN,
      plannedItemId: ITEM,
      threshold: 80,
      episode: 0,
      categoryName: 'Groceries',
      planName: 'October',
      actualAmountFormatted: '85.50',
      plannedAmountFormatted: '100.00',
      currency: 'PLN',
      recipientName: 'Ann',
    });
  });

  it('sends a personal plan to its owner only', async () => {
    planRepo.findById.mockResolvedValue(makePlan({ type: 'personal', ownerUserId: PARTNER }));
    spend(100_00n, 90_00n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledTimes(1);
    expect(detector.execute).toHaveBeenCalledWith(
      expect.objectContaining({ recipientUserId: PARTNER }),
    );
  });

  it('skips a member whose email bounces', async () => {
    notificationRepo.listMembersOfHousehold.mockResolvedValue([
      member(USER, 'Ann'),
      member(PARTNER, 'Bob', true),
    ]);
    spend(100_00n, 90_00n);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).toHaveBeenCalledTimes(1);
    expect(detector.execute).toHaveBeenCalledWith(
      expect.objectContaining({ recipientUserId: USER }),
    );
  });

  it('does nothing for an archived plan or an item without a planned amount', async () => {
    planRepo.findById.mockResolvedValue(makePlan({ archivedAt: makePlan().createdAt }));
    spend(100_00n, 90_00n);
    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });
    planRepo.findById.mockResolvedValue(makePlan());
    spend(0n, 90_00n);
    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    expect(detector.execute).not.toHaveBeenCalled();
  });

  it('logs and swallows a failure so the triggering change is not failed', async () => {
    actuals.read.mockRejectedValue(new Error('fx missing'));

    await expect(useCase.evaluatePlan({ planId: PLAN, householdId: HH })).resolves.toBeUndefined();

    expect(logError).toHaveBeenCalledWith({
      event: 'over_budget_check_failed',
      errType: 'Error',
      planId: PLAN,
    });
  });

  it('evaluateHousehold reports success once every active plan was checked', async () => {
    planRepo.list.mockResolvedValue([makePlan()]);
    spend(10000n, 8500n);

    await expect(useCase.evaluateHousehold({ householdId: HH })).resolves.toBe(true);
  });

  it('evaluateHousehold reports a failed plan check so the caller can retry', async () => {
    planRepo.list.mockResolvedValue([makePlan()]);
    actuals.read.mockRejectedValue(new Error('fx missing'));

    await expect(useCase.evaluateHousehold({ householdId: HH })).resolves.toBe(false);

    expect(logError).toHaveBeenCalledWith({
      event: 'over_budget_check_failed',
      errType: 'Error',
      householdId: HH,
    });
  });

  it('evaluateHousehold reports a failed plan lookup so the caller can retry', async () => {
    planRepo.list.mockRejectedValue(new Error('db down'));

    await expect(useCase.evaluateHousehold({ householdId: HH })).resolves.toBe(false);

    expect(logError).toHaveBeenCalledWith({
      event: 'over_budget_check_failed',
      errType: 'Error',
      householdId: HH,
    });
  });

  it('evaluates the active plans overlapping the span of the imported dates', async () => {
    planRepo.list.mockResolvedValue([makePlan()]);
    spend(100_00n, 90_00n);

    await useCase.evaluatePlansCoveringDates({
      householdId: HH,
      userId: USER,
      dates: [IsoDate.of('2026-10-25'), IsoDate.of('2026-09-28'), IsoDate.of('2026-10-02')],
    });

    expect(planRepo.list).toHaveBeenCalledWith({
      householdId: HH,
      viewerUserId: USER,
      status: 'active',
      overlapping: { start: '2026-09-28', end: '2026-10-25' },
    });
    expect(detector.execute).toHaveBeenCalledTimes(2);
  });

  it('checks no plan when no dates are given', async () => {
    await useCase.evaluatePlansCoveringDates({ householdId: HH, userId: USER, dates: [] });

    expect(planRepo.list).not.toHaveBeenCalled();
  });

  it('resolves the plans from the planned items and checks each plan once', async () => {
    const other = PlannedItemId.of('01900000-0000-7000-8000-0000000000d2');
    const third = PlannedItemId.of('01900000-0000-7000-8000-0000000000d3');
    plannedItems.findById.mockImplementation(async (id) =>
      id === other ? makeItem({ id: other, planId: OTHER_PLAN }) : makeItem({ id, planId: PLAN }),
    );
    spend(100_00n, 90_00n);

    await useCase.evaluatePlannedItems({
      householdId: HH,
      plannedItemIds: [ITEM, third, other, ITEM],
    });

    expect(planRepo.findById).toHaveBeenCalledTimes(2);
    expect(planRepo.findById).toHaveBeenCalledWith(PLAN, { householdId: HH });
    expect(planRepo.findById).toHaveBeenCalledWith(OTHER_PLAN, { householdId: HH });
  });

  it('checks no plan for an unknown planned item', async () => {
    plannedItems.findById.mockResolvedValue(null);

    await useCase.evaluatePlannedItems({ householdId: HH, plannedItemIds: [ITEM] });

    expect(planRepo.findById).not.toHaveBeenCalled();
  });
});
