import type { PlanId, PlannedItemId } from '../plans/ids.js';
import type { CategoryId } from '../categories/ids.js';
import type { Money } from '../shared/money.js';
import type { PlannedDirection } from '../plans/enums.js';
import type { IsoDate } from '../shared/ids.js';
import type { DateRange } from '../shared/date-range.js';
import type { CurrencyCode } from '../shared/currency.js';

export type ProgressBand = 'ok' | 'warning' | 'over';

export interface PlannedItemActuals {
  readonly plannedItemId: PlannedItemId;
  readonly categoryId: CategoryId;
  readonly direction: PlannedDirection;
  /** In the base currency; zero when `unconvertedPlanned` is set. */
  readonly planned: Money;
  /** Converted transactions only, each at the rate of its booking date. */
  readonly actual: Money;
  readonly remaining: Money;
  readonly progressBand: ProgressBand;
  /**
   * Transactions with no exchange rate on their booking date, summed per
   * original currency (spend positive on an expense line). Not in `actual`.
   */
  readonly unconvertedActual: readonly Money[];
  /**
   * The plan amount in its own currency when it has no exchange rate, else
   * null. When set, `planned` and `remaining` are zero, the band is `ok` and
   * the amount is not in the planned totals.
   */
  readonly unconvertedPlanned: Money | null;
}

export interface PlanActualsView {
  readonly planId: PlanId;
  readonly period: DateRange;
  readonly baseCurrency: CurrencyCode;
  readonly incomeLines: readonly PlannedItemActuals[];
  readonly expenseLines: readonly PlannedItemActuals[];
  readonly totalPlannedIncome: Money;
  readonly totalActualIncome: Money;
  readonly totalPlannedExpenses: Money;
  readonly totalActualExpenses: Money;
  readonly unplannedExpenses: Money;
  readonly unplannedIncome: Money;
  readonly net: Money;
  /**
   * Income (planned and unplanned) with no exchange rate on its booking date,
   * per original currency. Not in any total above.
   */
  readonly unconvertedIncome: readonly Money[];
  /** As `unconvertedIncome`, for expenses (spend positive). */
  readonly unconvertedExpenses: readonly Money[];
  readonly asOf: IsoDate;
}
