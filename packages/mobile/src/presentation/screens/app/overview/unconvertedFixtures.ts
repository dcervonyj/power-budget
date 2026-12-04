import type { MoneyDto, PlanDashboardResponseDto } from '@power-budget/shared-app/contract';
import { D7_CATEGORY_NAMES, D7_DASHBOARD } from './overviewFixtures.js';
import { toOverviewModel, type OverviewModel } from './overviewModel.js';

const USD: MoneyDto = { amountMinor: '1200', currency: 'USD' };
const EUR: MoneyDto = { amountMinor: '500', currency: 'EUR' };

function inCurrency(dto: MoneyDto, currency: string): MoneyDto {
  return { amountMinor: dto.amountMinor, currency };
}

/** The part A response for a plan in `currency` (the D7 month) with every amount converted. */
export function convertedIn(currency: string): PlanDashboardResponseDto {
  return {
    ...D7_DASHBOARD,
    baseCurrency: currency,
    incomeLines: D7_DASHBOARD.incomeLines.map((line) => inBase(line, currency)),
    expenseLines: D7_DASHBOARD.expenseLines.map((line) => inBase(line, currency)),
    totalPlannedIncome: inCurrency(D7_DASHBOARD.totalPlannedIncome, currency),
    totalActualIncome: inCurrency(D7_DASHBOARD.totalActualIncome, currency),
    totalPlannedExpenses: inCurrency(D7_DASHBOARD.totalPlannedExpenses, currency),
    totalActualExpenses: inCurrency(D7_DASHBOARD.totalActualExpenses, currency),
    unplannedExpenses: inCurrency(D7_DASHBOARD.unplannedExpenses, currency),
    unplannedIncome: inCurrency(D7_DASHBOARD.unplannedIncome, currency),
    net: inCurrency(D7_DASHBOARD.net, currency),
  };
}

function inBase(
  line: PlanDashboardResponseDto['expenseLines'][number],
  currency: string,
): PlanDashboardResponseDto['expenseLines'][number] {
  return {
    ...line,
    planned: inCurrency(line.planned, currency),
    actual: inCurrency(line.actual, currency),
    remaining: inCurrency(line.remaining, currency),
  };
}

/** Rent has a USD and a EUR transaction with no rate; the totals name them. */
export function mixedIn(currency: string): PlanDashboardResponseDto {
  const base = convertedIn(currency);

  return {
    ...base,
    expenseLines: base.expenseLines.map((line) =>
      line.categoryId === 'd7-rent' ? { ...line, unconvertedActual: [USD, EUR] } : line,
    ),
    unconvertedExpenses: [USD, EUR],
  };
}

/** Rent: nothing converted (no actual, plan amount in USD); income of EUR has no rate either. */
export function allUnconvertedIn(currency: string): PlanDashboardResponseDto {
  const base = convertedIn(currency);
  const zero: MoneyDto = { amountMinor: '0', currency };

  return {
    ...base,
    expenseLines: base.expenseLines.map((line) =>
      line.categoryId === 'd7-rent'
        ? {
            ...line,
            planned: zero,
            actual: zero,
            remaining: zero,
            progressBand: 'ok',
            unconvertedActual: [USD],
            unconvertedPlanned: { amountMinor: '340000', currency: 'USD' },
          }
        : line,
    ),
    unconvertedExpenses: [USD],
    unconvertedIncome: [EUR],
  };
}

export function modelOf(dto: PlanDashboardResponseDto): OverviewModel {
  return toOverviewModel(dto, 'October', D7_CATEGORY_NAMES);
}
