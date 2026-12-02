import type { OverBudgetEvaluator } from '../../domain/notifications/ports.js';

/** For specs that are not about over-budget emails. */
export const noopOverBudgetEvaluator: OverBudgetEvaluator = {
  evaluatePlan: async () => undefined,
  evaluateActivePlans: async () => undefined,
};
