import type { OverBudgetEvaluator } from '../../domain/notifications/ports.js';

/** For specs that are not about over-budget emails. */
export const noopOverBudgetEvaluator: OverBudgetEvaluator = {
  evaluatePlan: async () => undefined,
  evaluatePlannedItems: async () => undefined,
  evaluatePlansCoveringDates: async () => undefined,
  evaluateHousehold: async () => true,
};
