import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMock, type DeepMocked } from '@golevelup/ts-vitest';
import type { PlanActualsView, PlannedItemActuals } from '@power-budget/core';
import type { HouseholdMemberRow } from '../../../../domain/notifications/entities.js';
import type { NotificationRepository } from '../../../../domain/notifications/ports.js';
import type { CategoryRepository } from '../../../../domain/categories/ports.js';
import type { PlanActualsReader, PlanRepository } from '../../../../domain/plans/ports.js';
import {
  CATEGORY,
  HH,
  ITEM,
  PARTNER,
  PLAN,
  USER,
  makeCategory,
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
  let actuals: DeepMocked<PlanActualsReader>;
  let notificationRepo: DeepMocked<NotificationRepository>;
  let detector: DeepMocked<OverBudgetDetectorUseCase>;
  let logError: ReturnType<typeof vi.fn<(message: string) => void>>;
  let useCase: EvaluateOverBudgetUseCase;

  beforeEach(() => {
    planRepo = createMock<PlanRepository>();
    planRepo.findById.mockResolvedValue(makePlan());
    actuals = createMock<PlanActualsReader>();
    const categories = createMock<CategoryRepository>();
    categories.findById.mockResolvedValue(makeCategory({ name: 'Groceries' }));
    notificationRepo = createMock<NotificationRepository>();
    notificationRepo.listMembersOfHousehold.mockResolvedValue([
      member(USER, 'Ann'),
      member(PARTNER, 'Bob'),
    ]);
    detector = createMock<OverBudgetDetectorUseCase>();
    logError = vi.fn<(message: string) => void>();
    useCase = new EvaluateOverBudgetUseCase(
      planRepo,
      actuals,
      categories,
      notificationRepo,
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
    [79_99n, null],
    [80_00n, 80],
    [99_99n, 80],
    [100_00n, 100],
    [250_00n, 100],
  ])('with %s of 100.00 spent the threshold is %s', async (actualMinor, threshold) => {
    spend(100_00n, actualMinor);

    await useCase.evaluatePlan({ planId: PLAN, householdId: HH });

    if (threshold === null) {
      expect(detector.execute).not.toHaveBeenCalled();
    } else {
      expect(detector.execute).toHaveBeenCalledTimes(2);
      expect(detector.execute).toHaveBeenCalledWith(
        expect.objectContaining({ threshold, planId: PLAN, plannedItemId: ITEM }),
      );
    }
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

    expect(logError).toHaveBeenCalledWith(`Over-budget check of plan ${PLAN} failed: fx missing`);
  });

  it('evaluates every active plan of the user covering today', async () => {
    planRepo.list.mockResolvedValue([makePlan()]);
    spend(100_00n, 90_00n);

    await useCase.evaluateActivePlans({ householdId: HH, userId: USER });

    expect(planRepo.list).toHaveBeenCalledWith({
      householdId: HH,
      viewerUserId: USER,
      status: 'active',
      overlapping: { start: '2026-10-21', end: '2026-10-21' },
    });
    expect(detector.execute).toHaveBeenCalledTimes(2);
  });
});
