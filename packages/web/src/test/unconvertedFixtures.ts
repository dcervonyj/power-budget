import type { CategoryDto } from '@power-budget/shared-app/contract';
import type { CapturedPlan } from './fixtures/real/captured.js';
import { category } from './dashboardFixtures.js';

export { PLAN_CONVERTED } from './fixtures/real/plan-converted.js';
export { PLAN_MIXED } from './fixtures/real/plan-mixed.js';
export { PLAN_MULTI_ITEM } from './fixtures/real/plan-multi-item.js';
export { PLAN_MANY_CATEGORIES } from './fixtures/real/plan-many-categories.js';
export { PLAN_USD_NO_RATES } from './fixtures/real/plan-usd-no-rates.js';
export { PLAN_CATEGORY_ALL_UNCONVERTED } from './fixtures/real/plan-category-all-unconverted.js';
export { PLAN_RUB_NO_RATES } from './fixtures/real/plan-rub-no-rates.js';
export { UNPLANNED_MARKS } from './fixtures/real/unplanned-marks.js';
export { UNPLANNED_USD_NO_RATES } from './fixtures/real/unplanned-usd-no-rates.js';
export type { CapturedPlan };

/**
 * The reference catalogue for a captured plan. The dashboard names categories by id only, so the
 * names come from the spec that captured the plan: one per distinct category, in line order.
 */
export function categoriesOf(captured: CapturedPlan, names: readonly string[]): CategoryDto[] {
  const ids = [...new Set(captured.dashboard.expenseLines.map((line) => line.categoryId))];

  return ids.map((id, index) => category(id, names[index] ?? 'Unnamed', 'expense'));
}
