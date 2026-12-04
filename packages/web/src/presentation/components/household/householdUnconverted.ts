import { parseMinorUnits } from '@power-budget/core';
import type { HouseholdDashboardCategoryDto } from '@power-budget/shared-app/contract';
import type { MoneyAmount } from '../../../domain/dashboard/PlanDashboard.js';

/** The category's amounts with no exchange rate, one per original currency, as exact money. */
export function householdUnconverted(category: HouseholdDashboardCategoryDto): MoneyAmount[] {
  return category.unconverted.map(toMoneyAmount);
}

function toMoneyAmount(amount: { amountMinor: string; currency: string }): MoneyAmount {
  return { amountMinor: parseMinorUnits(amount.amountMinor), currency: amount.currency };
}
