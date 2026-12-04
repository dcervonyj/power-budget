import type { CapturedPlan } from './fixtures/real/captured.js';
import { toOverviewModel, type OverviewModel } from './overviewModel.js';

export { PLAN_CONVERTED } from './fixtures/real/plan-converted.js';
export { PLAN_MIXED } from './fixtures/real/plan-mixed.js';
export { PLAN_MANY_CATEGORIES } from './fixtures/real/plan-many-categories.js';
export { PLAN_USD_NO_RATES } from './fixtures/real/plan-usd-no-rates.js';
export { PLAN_CATEGORY_ALL_UNCONVERTED } from './fixtures/real/plan-category-all-unconverted.js';
export { PLAN_RUB_NO_RATES } from './fixtures/real/plan-rub-no-rates.js';
export type { CapturedPlan };

/** The category names of the spec that captured the plans, in line order (the dashboard has ids only). */
const NAMES = ['Groceries', 'Travel', 'Health', 'Transport', 'Home'];

/** The Overview model of a plan captured from the real backend. */
export function modelOf(captured: CapturedPlan): OverviewModel {
  const ids = [...new Set(captured.dashboard.expenseLines.map((line) => line.categoryId))];
  const names = new Map(ids.map((id, index) => [id, NAMES[index] ?? 'Unnamed']));

  return toOverviewModel(captured.dashboard, captured.plan.name, names);
}
