import { describe, it, expect, beforeEach } from 'vitest';
import { createMock, type DeepMocked } from '@golevelup/ts-vitest';
import { HouseholdId } from '@power-budget/core';
import type {
  OverBudgetEvaluator,
  OverBudgetThresholdRepository,
} from '../../../../domain/notifications/ports.js';
import { HH } from '../../../../test/doubles/plans.js';
import { RetryPendingOverBudgetEvaluationsUseCase } from '../RetryPendingOverBudgetEvaluationsUseCase.js';

function household(n: number): HouseholdId {
  return HouseholdId.of(`01900000-0000-7000-8000-${String(n).padStart(12, '0')}`);
}

describe('RetryPendingOverBudgetEvaluationsUseCase', () => {
  let thresholds: DeepMocked<OverBudgetThresholdRepository>;
  let evaluator: DeepMocked<OverBudgetEvaluator>;
  let useCase: RetryPendingOverBudgetEvaluationsUseCase;

  beforeEach(() => {
    thresholds = createMock<OverBudgetThresholdRepository>();
    thresholds.findPendingEvaluation.mockResolvedValueOnce([HH]).mockResolvedValue([]);
    thresholds.saveVersion.mockResolvedValue(4);
    evaluator = createMock<OverBudgetEvaluator>();
    useCase = new RetryPendingOverBudgetEvaluationsUseCase(thresholds, evaluator);
  });

  it('checks a pending household and clears the mark for the save version it read', async () => {
    evaluator.evaluateHousehold.mockResolvedValue(true);

    await useCase.execute();

    expect(evaluator.evaluateHousehold).toHaveBeenCalledWith({ householdId: HH });
    expect(thresholds.markEvaluated).toHaveBeenCalledWith(HH, 4);
  });

  it('keeps the mark when the check fails again', async () => {
    evaluator.evaluateHousehold.mockResolvedValue(false);

    await useCase.execute();

    expect(thresholds.markEvaluated).not.toHaveBeenCalled();
  });

  it('does nothing when no household is pending', async () => {
    thresholds.findPendingEvaluation.mockReset();
    thresholds.findPendingEvaluation.mockResolvedValue([]);

    await useCase.execute();

    expect(evaluator.evaluateHousehold).not.toHaveBeenCalled();
  });

  it('walks past 50 households that keep failing so later ones are retried', async () => {
    const failing = Array.from({ length: 50 }, (_unused, i) => household(i + 1));
    const later = household(99);
    thresholds.findPendingEvaluation.mockReset();
    thresholds.findPendingEvaluation
      .mockResolvedValueOnce(failing)
      .mockResolvedValueOnce([later])
      .mockResolvedValue([]);
    evaluator.evaluateHousehold.mockImplementation(async (input) => input.householdId === later);

    await useCase.execute();

    expect(thresholds.findPendingEvaluation.mock.calls).toEqual([
      [50, null],
      [50, household(50)],
      [50, later],
    ]);
    expect(thresholds.markEvaluated).toHaveBeenCalledTimes(1);
    expect(thresholds.markEvaluated).toHaveBeenCalledWith(later, 4);
  });
});
