import type { HouseholdId } from '@power-budget/core';
import type {
  OverBudgetEvaluator,
  OverBudgetThresholdRepository,
} from '../../../domain/notifications/ports.js';

const BATCH = 50;

/**
 * Re-runs the over-budget check of every household whose saved thresholds were not checked yet
 * (the check right after the save failed). Run by the worker every few minutes; the dedupe key
 * keeps a level that was already sent from going out twice. Walks all pending households in id
 * order, one batch at a time, so households that keep failing cannot starve the others.
 */
export class RetryPendingOverBudgetEvaluationsUseCase {
  constructor(
    private readonly thresholds: OverBudgetThresholdRepository,
    private readonly overBudget: OverBudgetEvaluator,
  ) {}

  async execute(): Promise<void> {
    let after: HouseholdId | null = null;
    for (;;) {
      const batch = await this.thresholds.findPendingEvaluation(BATCH, after);
      const last = batch[batch.length - 1];
      if (last === undefined) {
        return;
      }
      for (const householdId of batch) {
        await this.retryOne(householdId);
      }
      after = last;
    }
  }

  private async retryOne(householdId: HouseholdId): Promise<void> {
    const version = await this.thresholds.saveVersion(householdId);
    if (await this.overBudget.evaluateHousehold({ householdId })) {
      await this.thresholds.markEvaluated(householdId, version);
    }
  }
}
