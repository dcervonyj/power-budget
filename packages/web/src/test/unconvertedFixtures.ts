import type {
  PlanDashboardResponseDto,
  PlanDto,
  UnplannedTransactionPageDto,
} from '@power-budget/shared-app/contract';

type Line = PlanDashboardResponseDto['expenseLines'][number];

/** The shape part A (FX-001) returns for a plan whose amounts all converted. */
export function converted(currency: string): PlanDashboardResponseDto {
  const money = (amountMinor: string): { amountMinor: string; currency: string } => ({
    amountMinor,
    currency,
  });

  return {
    planId: 'plan-fx',
    period: { start: '2026-10-01', end: '2026-10-31' },
    baseCurrency: currency,
    incomeLines: [],
    expenseLines: [expenseLine('item-food', 'cat-groceries', money('100000'), money('40000'))],
    totalPlannedIncome: money('0'),
    totalActualIncome: money('0'),
    totalPlannedExpenses: money('100000'),
    totalActualExpenses: money('40000'),
    unplannedExpenses: money('0'),
    unplannedIncome: money('0'),
    net: money('-40000'),
    unconvertedIncome: [],
    unconvertedExpenses: [],
    asOf: '2026-10-21',
  };
}

export function expenseLine(
  plannedItemId: string,
  categoryId: string,
  planned: { amountMinor: string; currency: string },
  actual: { amountMinor: string; currency: string },
): Line {
  const remaining = String(BigInt(planned.amountMinor) - BigInt(actual.amountMinor));

  return {
    plannedItemId,
    categoryId,
    direction: 'expense',
    planned,
    actual,
    remaining: { amountMinor: remaining, currency: planned.currency },
    progressBand: 'ok',
    unconvertedActual: [],
    unconvertedPlanned: null,
  };
}

/** One USD transaction and one EUR transaction have no rate; the rest converted. */
export function mixed(currency: string): PlanDashboardResponseDto {
  const base = converted(currency);
  const [line] = base.expenseLines;
  if (line === undefined) {
    throw new Error('fixture has no line');
  }

  return {
    ...base,
    expenseLines: [
      {
        ...line,
        unconvertedActual: [
          { amountMinor: '1200', currency: 'USD' },
          { amountMinor: '500', currency: 'EUR' },
        ],
      },
    ],
    unconvertedExpenses: [
      { amountMinor: '1200', currency: 'USD' },
      { amountMinor: '500', currency: 'EUR' },
    ],
  };
}

/** Nothing converted: no actual, no planned amount, only the original amounts. */
export function allUnconverted(currency: string): PlanDashboardResponseDto {
  const zero = { amountMinor: '0', currency };
  const base = converted(currency);

  return {
    ...base,
    expenseLines: [
      {
        ...expenseLine('item-food', 'cat-groceries', zero, zero),
        unconvertedActual: [{ amountMinor: '2500', currency: 'USD' }],
        unconvertedPlanned: { amountMinor: '10000', currency: 'USD' },
      },
    ],
    totalPlannedExpenses: zero,
    totalActualExpenses: zero,
    net: zero,
    unconvertedExpenses: [{ amountMinor: '2500', currency: 'USD' }],
    unconvertedIncome: [{ amountMinor: '7000', currency: 'USD' }],
  };
}

export function plan(currency: string): PlanDto {
  return {
    id: 'plan-fx',
    name: 'October',
    type: 'personal',
    ownerUserId: 'user-1',
    periodKind: 'monthly',
    period: { start: '2026-10-01', end: '2026-10-31' },
    baseCurrency: currency,
    archivedAt: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
  };
}

export const UNPLANNED_WITH_UNCONVERTED: UnplannedTransactionPageDto = {
  items: [
    {
      id: 'tx-usd',
      description: 'Hotel',
      amountMinor: '-1200',
      currency: 'USD',
      occurredOn: '2026-10-12',
      accountId: 'acc-1',
      source: 'bank',
      unconverted: true,
    },
    {
      id: 'tx-pln',
      description: 'Bakery',
      amountMinor: '-1000',
      currency: 'PLN',
      occurredOn: '2026-10-13',
      accountId: 'acc-1',
      source: 'bank',
      unconverted: false,
    },
  ],
  nextCursor: null,
};
