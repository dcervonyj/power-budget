import { describe, it, expect, beforeEach } from 'vitest';
import { createMock, type DeepMocked } from '@golevelup/ts-vitest';
import { HouseholdId, UserId } from '@power-budget/core';
import type {
  OverBudgetEvaluator,
  OverBudgetThresholdRepository,
} from '../../../domain/notifications/ports.js';
import type { HouseholdAccess } from '../services/HouseholdAccess.js';
import { UpdateHouseholdNotificationSettingsUseCase } from './HouseholdNotificationSettingsUseCases.js';

const HH = HouseholdId.of('01900000-0000-7000-8000-0000000000a1');
const USER = UserId.of('01900000-0000-7000-8000-0000000000b1');

describe('UpdateHouseholdNotificationSettingsUseCase', () => {
  let thresholds: DeepMocked<OverBudgetThresholdRepository>;
  let evaluator: DeepMocked<OverBudgetEvaluator>;
  let useCase: UpdateHouseholdNotificationSettingsUseCase;

  beforeEach(() => {
    thresholds = createMock<OverBudgetThresholdRepository>();
    evaluator = createMock<OverBudgetEvaluator>();
    useCase = new UpdateHouseholdNotificationSettingsUseCase(
      thresholds,
      createMock<HouseholdAccess>(),
      evaluator,
    );
  });

  it('checks the household after the save and clears the pending mark', async () => {
    thresholds.save.mockResolvedValue(7);
    evaluator.evaluateHousehold.mockResolvedValue(true);

    const saved = await useCase.execute({
      userId: USER,
      householdId: HH,
      overBudgetThresholds: [120, 50],
    });

    expect(saved).toEqual({ overBudgetThresholds: [50, 120] });
    expect(thresholds.save).toHaveBeenCalledWith(HH, [50, 120]);
    expect(evaluator.evaluateHousehold).toHaveBeenCalledWith({ householdId: HH });
    expect(thresholds.markEvaluated).toHaveBeenCalledWith(HH, 7);
  });

  it('keeps the pending mark and still answers when the check failed', async () => {
    evaluator.evaluateHousehold.mockResolvedValue(false);

    const saved = await useCase.execute({
      userId: USER,
      householdId: HH,
      overBudgetThresholds: [50],
    });

    expect(saved).toEqual({ overBudgetThresholds: [50] });
    expect(thresholds.markEvaluated).not.toHaveBeenCalled();
  });
});
