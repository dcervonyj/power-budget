import { validateOverBudgetThresholds, type HouseholdId, type UserId } from '@power-budget/core';
import { InvalidOverBudgetThresholdsError } from '../../../domain/auth/errors.js';
import type {
  OverBudgetEvaluator,
  OverBudgetThresholdRepository,
} from '../../../domain/notifications/ports.js';
import type { HouseholdAccess } from '../services/HouseholdAccess.js';

export interface HouseholdNotificationSettingsInput {
  readonly userId: UserId;
  readonly householdId: HouseholdId;
}

export interface HouseholdNotificationSettings {
  readonly overBudgetThresholds: number[];
}

/** The owner's view of the over-budget email thresholds (REQ-003B). */
export class GetHouseholdNotificationSettingsUseCase {
  constructor(
    private readonly thresholds: OverBudgetThresholdRepository,
    private readonly access: HouseholdAccess,
  ) {}

  async execute(input: HouseholdNotificationSettingsInput): Promise<HouseholdNotificationSettings> {
    await this.access.assertOwner(input.householdId, input.userId);

    return { overBudgetThresholds: await this.thresholds.find(input.householdId) };
  }
}

/**
 * Validates and saves the thresholds; nothing is saved when the list is invalid. After a save the
 * household's active plans are checked at once, so a newly added level that is already crossed
 * is sent without waiting for the next transaction or plan edit. The save marks the check as
 * pending; a check that failed leaves the mark and the worker retries it
 * (RetryPendingOverBudgetEvaluationsUseCase).
 */
export class UpdateHouseholdNotificationSettingsUseCase {
  constructor(
    private readonly thresholds: OverBudgetThresholdRepository,
    private readonly access: HouseholdAccess,
    private readonly overBudget: OverBudgetEvaluator,
  ) {}

  async execute(
    input: HouseholdNotificationSettingsInput & {
      readonly overBudgetThresholds: unknown;
    },
  ): Promise<HouseholdNotificationSettings> {
    await this.access.assertOwner(input.householdId, input.userId);
    const checked = validateOverBudgetThresholds(input.overBudgetThresholds);
    if (!checked.ok) {
      throw new InvalidOverBudgetThresholdsError(checked.error);
    }
    const version = await this.thresholds.save(input.householdId, checked.value);
    if (await this.overBudget.evaluateHousehold({ householdId: input.householdId })) {
      await this.thresholds.markEvaluated(input.householdId, version);
    }

    return { overBudgetThresholds: checked.value };
  }
}
