import { isSupportedCurrency, resolveFxRate } from '@power-budget/core';
import type { CurrencyCode, FxRateHistory, PlanId, HouseholdId, UserId } from '@power-budget/core';
import type {
  PlanRepository,
  UnplannedTransactionItem,
  UnplannedTransactionList,
  UnplannedTransactionListItem,
  UnplannedTransactionReader,
} from '../../../domain/plans/ports.js';
import { findVisiblePlan } from '../plan-lookup.js';
import type { PlanFxRatesLoader } from '../plan-fx-rates.js';

export const UNPLANNED_DEFAULT_LIMIT = 50;
export const UNPLANNED_MAX_LIMIT = 200;

export interface GetUnplannedTransactionsInput {
  readonly planId: PlanId;
  readonly householdId: HouseholdId;
  readonly userId: UserId;
  readonly direction: 'income' | 'expense';
  readonly cursor?: string;
  readonly limit?: number;
}

export class GetUnplannedTransactionsUseCase {
  constructor(
    private readonly planRepo: PlanRepository,
    private readonly unplannedReader: UnplannedTransactionReader,
    private readonly fxRates: PlanFxRatesLoader,
  ) {}

  /**
   * Rows keep their own currency. A row the dashboard could not convert (no
   * rate on its booking date) is marked `unconverted`: it is not in the totals.
   */
  async execute(input: GetUnplannedTransactionsInput): Promise<UnplannedTransactionList> {
    // A partner's personal plan is not visible either (PLAN_NOT_FOUND).
    const plan = await findVisiblePlan(this.planRepo, input);
    const base = this.fxRates.baseCurrencyOf(plan);
    const page = await this.unplannedReader.list({
      householdId: input.householdId,
      // Accounts and transactions are private to their owner (PRODUCT §4.9): the
      // partner's unplanned transactions only count in the dashboard totals.
      ownerUserId: input.userId,
      // ACC-001: a shared plan leaves personal accounts out of its totals, so of its list too.
      includePersonalAccounts: plan.type === 'personal',
      periodStart: plan.period.start,
      periodEnd: plan.period.end,
      direction: input.direction,
      cursor: input.cursor,
      limit: this.clampLimit(input.limit),
    });
    // The common case (every row in the base currency) needs no rates at all.
    const history = page.items.some((item) => item.currency !== base)
      ? await this.fxRates.loadHistory(plan)
      : null;

    return {
      items: page.items.map((item) => this.toListItem(item, base, history)),
      nextCursor: page.nextCursor,
    };
  }

  private toListItem(
    item: UnplannedTransactionItem,
    base: CurrencyCode,
    history: FxRateHistory | null,
  ): UnplannedTransactionListItem {
    if (item.currency === base || history === null) {
      return { ...item, unconverted: false };
    }
    const converts =
      isSupportedCurrency(item.currency) &&
      resolveFxRate(item.currency, base, history.tableOn(item.occurredOn)) !== null;

    return { ...item, unconverted: !converts };
  }

  private clampLimit(limit: number | undefined): number {
    if (limit === undefined || !Number.isInteger(limit) || limit < 1) {
      return UNPLANNED_DEFAULT_LIMIT;
    }

    return Math.min(limit, UNPLANNED_MAX_LIMIT);
  }
}
