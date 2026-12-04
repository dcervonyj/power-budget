import type { Plan, PlannedItem } from '../domain/plans/entities.js';
import type { Transaction, Mapping, Transfer } from '../domain/transactions/entities.js';
import type {
  PlanActualsView,
  PlannedItemActuals,
  ProgressBand,
} from '../domain/dashboard/entities.js';
import type { FxRateTable } from '../domain/currency/entities.js';
import type { TransactionId } from '../domain/transactions/ids.js';
import type { PlannedItemId } from '../domain/plans/ids.js';
import type { IsoDate } from '../domain/shared/ids.js';
import type { CurrencyCode } from '../domain/shared/currency.js';
import { Money } from '../domain/shared/money.js';
import { tryConvertMoney } from './convert-money.js';
import type { ExactAmount } from './convert-actuals.js';
import {
  EXACT_ZERO,
  addExact,
  mergeUnconverted,
  roundExact,
  subtractExact,
  sumActuals,
} from './convert-actuals.js';
import { absMinor, countedTransactions, planPeriodToDateRange } from './counted-transactions.js';
import type { FxRateHistory } from './fx-rate-history.js';

export interface ComputePlanActualsParams {
  /** Only the id, period and base currency are read. */
  plan: Pick<Plan, 'id' | 'period' | 'baseCurrency'>;
  plannedItems: readonly PlannedItem[];
  /**
   * Candidate transactions; only the ones booked inside the plan period, not
   * ignored, not cancelled and not part of an active transfer are counted.
   */
  transactions: readonly Transaction[];
  mappings: readonly Mapping[];
  transfers: readonly Transfer[];
  /** One rate snapshot for the plan amounts (planned items). */
  fxTable: FxRateTable;
  /** Rates for actual spending: each transaction converts at the rate of its booking date. */
  fxHistory: FxRateHistory;
  clock: () => IsoDate;
}

interface ItemLine {
  readonly line: PlannedItemActuals;
  /** The line's actual before rounding, so totals round once too. */
  readonly exactActual: ExactAmount;
}

interface TransactionsByItem {
  readonly mapped: ReadonlyMap<PlannedItemId, readonly Transaction[]>;
  readonly unmapped: readonly Transaction[];
}

/** ok below 80% of the plan, warning from 80%, over from 100% (any actual on a zero plan). */
export function progressBand(plannedMinor: bigint, actualMinor: bigint): ProgressBand {
  if (plannedMinor === 0n) {
    return actualMinor > 0n ? 'over' : 'ok';
  }
  if (actualMinor >= plannedMinor) {
    return 'over';
  }
  if (actualMinor * 100n >= plannedMinor * 80n) {
    return 'warning';
  }

  return 'ok';
}

/**
 * Groups transactions by the planned item of this plan they are mapped to.
 * A transaction mapped to an item of another plan belongs to that plan and is
 * left out here; only transactions with no mapping at all are unplanned.
 */
function groupByItem(
  transactions: readonly Transaction[],
  mappings: readonly Mapping[],
  plannedItems: readonly PlannedItem[],
): TransactionsByItem {
  const txToItem = new Map<TransactionId, PlannedItemId>();
  for (const m of mappings) {
    txToItem.set(m.transactionId, m.plannedItemId);
  }
  const mapped = new Map<PlannedItemId, Transaction[]>(plannedItems.map((item) => [item.id, []]));
  const unmapped: Transaction[] = [];
  for (const tx of transactions) {
    const itemId = txToItem.get(tx.id);
    if (itemId === undefined) {
      unmapped.push(tx);
      continue;
    }
    mapped.get(itemId)?.push(tx);
  }

  return { mapped, unmapped };
}

function itemLine(
  item: PlannedItem,
  transactions: readonly Transaction[],
  base: CurrencyCode,
  fxTable: FxRateTable,
  fxHistory: FxRateHistory,
): ItemLine {
  const planned = tryConvertMoney(item.amount, base, fxTable);
  const plannedMinor = planned === null ? 0n : absMinor(planned.amountMinor);
  const actuals = sumActuals(item.direction, transactions, base, fxHistory);
  const actualMinor = roundExact(actuals.exact);
  const common = {
    plannedItemId: item.id,
    categoryId: item.categoryId,
    direction: item.direction,
    planned: Money.of(plannedMinor, base),
    actual: Money.of(actualMinor, base),
    unconvertedActual: actuals.unconverted,
  };
  if (planned === null) {
    // No rate for the plan amount: no remaining and no band can be claimed.
    return {
      line: {
        ...common,
        remaining: Money.zero(base),
        progressBand: 'ok',
        unconvertedPlanned: Money.of(absMinor(item.amount.amountMinor), item.amount.currency),
      },
      exactActual: actuals.exact,
    };
  }

  return {
    line: {
      ...common,
      remaining: Money.of(plannedMinor - actualMinor, base),
      progressBand: progressBand(plannedMinor, actualMinor),
      unconvertedPlanned: null,
    },
    exactActual: actuals.exact,
  };
}

function sumPlannedMinor(lines: readonly ItemLine[]): bigint {
  return lines.reduce((sum, { line }) => sum + line.planned.amountMinor, 0n);
}

function sumExactActual(lines: readonly ItemLine[]): ExactAmount {
  return lines.reduce((sum, { exactActual }) => addExact(sum, exactActual), EXACT_ZERO);
}

function toLine(itemLine: ItemLine): PlannedItemActuals {
  return itemLine.line;
}

function unconvertedOf(itemLine: ItemLine): readonly Money[] {
  return itemLine.line.unconvertedActual;
}

/**
 * The plan dashboard: planned vs actual per item, unplanned totals and the net,
 * all in the plan's base currency. Sums are signed per direction, so a refund
 * mapped to an expense item reduces its spend.
 *
 * Plan amounts convert with one rate snapshot (`fxTable`), rounded per item.
 * Actual spending converts each transaction at the rate of its own booking
 * date (`fxHistory`) and keeps full precision: every figure (line actual,
 * totals, unplanned, net) is rounded once, half to even, from the exact sum,
 * so a total can differ from the sum of its rounded lines by a minor unit.
 * A transaction with no rate on its booking date is left out of every figure
 * and reported per currency in `unconvertedActual` / `unconvertedIncome` /
 * `unconvertedExpenses`; nothing throws because of a missing rate.
 */
export function computePlanActuals({
  plan,
  plannedItems,
  transactions,
  mappings,
  transfers,
  fxTable,
  fxHistory,
  clock,
}: ComputePlanActualsParams): PlanActualsView {
  const base = plan.baseCurrency;
  const period = planPeriodToDateRange(plan.period);
  const counted = countedTransactions(transactions, transfers, period);
  const { mapped, unmapped } = groupByItem(counted, mappings, plannedItems);

  const incomeLines: ItemLine[] = [];
  const expenseLines: ItemLine[] = [];
  for (const item of plannedItems) {
    const line = itemLine(item, mapped.get(item.id) ?? [], base, fxTable, fxHistory);
    if (item.direction === 'income') {
      incomeLines.push(line);
    } else {
      expenseLines.push(line);
    }
  }

  // Unplanned money has no direction of its own: inflows are income, outflows expense.
  const unplannedIncome = sumActuals(
    'income',
    unmapped.filter((tx) => tx.amount.amountMinor > 0n),
    base,
    fxHistory,
  );
  const unplannedExpenses = sumActuals(
    'expense',
    unmapped.filter((tx) => tx.amount.amountMinor <= 0n),
    base,
    fxHistory,
  );
  const exactIncome = sumExactActual(incomeLines);
  const exactExpenses = sumExactActual(expenseLines);

  return {
    planId: plan.id,
    period,
    baseCurrency: base,
    incomeLines: incomeLines.map(toLine),
    expenseLines: expenseLines.map(toLine),
    totalPlannedIncome: Money.of(sumPlannedMinor(incomeLines), base),
    totalActualIncome: Money.of(roundExact(exactIncome), base),
    totalPlannedExpenses: Money.of(sumPlannedMinor(expenseLines), base),
    totalActualExpenses: Money.of(roundExact(exactExpenses), base),
    unplannedExpenses: Money.of(roundExact(unplannedExpenses.exact), base),
    unplannedIncome: Money.of(roundExact(unplannedIncome.exact), base),
    // PRODUCT §4.11: (planned + unplanned income) - (planned + unplanned expense).
    net: Money.of(
      roundExact(
        subtractExact(
          addExact(exactIncome, unplannedIncome.exact),
          addExact(exactExpenses, unplannedExpenses.exact),
        ),
      ),
      base,
    ),
    unconvertedIncome: mergeUnconverted(
      ...incomeLines.map(unconvertedOf),
      unplannedIncome.unconverted,
    ),
    unconvertedExpenses: mergeUnconverted(
      ...expenseLines.map(unconvertedOf),
      unplannedExpenses.unconverted,
    ),
    asOf: clock(),
  };
}
