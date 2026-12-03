import { IsoDate, fxRateHistory, isSupportedCurrency } from '@power-budget/core';
import type { CurrencyCode, FxRate, FxRateHistory, FxRateTable } from '@power-budget/core';
import type { FxRateRepository } from '../../domain/fx/index.js';
import { FX_CARRY_FORWARD_DAYS } from '../../domain/fx/index.js';
import type { Plan } from '../../domain/plans/entities.js';

const ONE_DAY_MS = 86_400_000;
/** No age limit in practice: the nearest previous published rate is used however old it is. */
const FX_ANY_AGE_DAYS = 36_500;

export interface PlanFxRates {
  /** The day the plan amounts' rates are taken for: asOf, or the period end for a past plan. */
  readonly rateDate: IsoDate;
  /** One snapshot for the plan amounts (planned items). */
  readonly table: FxRateTable;
  /** Rates for actual spending: the table that applies on each booking date of the period. */
  readonly history: FxRateHistory;
}

/**
 * Loads the rates a plan's money is converted with. Plan amounts use one
 * snapshot. Actual spending uses the rate of each transaction's booking date:
 * the latest rate published on or before that day, however old (weekends and holidays reuse the previous
 * published day). A missing rate is never an error here: core reports the
 * amount as unconverted instead.
 */
export class PlanFxRatesLoader {
  constructor(protected readonly fxRepo: FxRateRepository) {}

  async load(plan: Plan, asOf: Date): Promise<PlanFxRates> {
    const today = IsoDate.of(asOf.toISOString().slice(0, 10));
    const rateDate = today < plan.period.end ? today : plan.period.end;
    const [table, history] = await Promise.all([this.fetchTable(rateDate), this.loadHistory(plan)]);

    return { rateDate, table, history };
  }

  /**
   * Rates for every booking date inside the plan period: the ones published
   * in the period plus, per pair, the latest one published before it (however
   * old), which is what the first days of the period convert with.
   */
  async loadHistory(plan: Plan): Promise<FxRateHistory> {
    const [before, inPeriod] = await Promise.all([
      this.fetchLatestBefore(plan.period.start),
      this.fetchRates(plan.period.start, plan.period.end),
    ]);

    return fxRateHistory([...before.values(), ...inPeriod]);
  }

  /** A loader for one cron run: each table and each period's rates are fetched once, however many plans ask. */
  runScoped(): PlanFxRatesLoader {
    return new RunScopedPlanFxRatesLoader(this.fxRepo);
  }

  /** Throws UNSUPPORTED_CURRENCY when the stored base currency is not one the app knows. */
  baseCurrencyOf(plan: Plan): CurrencyCode {
    if (!isSupportedCurrency(plan.baseCurrency)) {
      throw new Error(
        `UNSUPPORTED_CURRENCY: Plan ${plan.id} has base currency ${plan.baseCurrency}`,
      );
    }

    return plan.baseCurrency;
  }

  protected fetchTable(rateDate: IsoDate): Promise<FxRateTable> {
    return this.fxRepo.getTable(rateDate, FX_CARRY_FORWARD_DAYS);
  }

  protected fetchLatestBefore(day: IsoDate): Promise<FxRateTable> {
    const previousDay = IsoDate.of(
      new Date(Date.parse(`${day}T00:00:00.000Z`) - ONE_DAY_MS).toISOString().slice(0, 10),
    );

    return this.fxRepo.getTable(previousDay, FX_ANY_AGE_DAYS);
  }

  protected fetchRates(from: IsoDate, to: IsoDate): Promise<FxRate[]> {
    return this.fxRepo.listBetween(from, to);
  }
}

class RunScopedPlanFxRatesLoader extends PlanFxRatesLoader {
  private readonly tables = new Map<IsoDate, Promise<FxRateTable>>();
  private readonly ranges = new Map<string, Promise<FxRate[]>>();
  private readonly before = new Map<IsoDate, Promise<FxRateTable>>();

  protected override fetchLatestBefore(day: IsoDate): Promise<FxRateTable> {
    const cached = this.before.get(day);
    if (cached !== undefined) {
      return cached;
    }
    const fetched = super.fetchLatestBefore(day);
    this.before.set(day, fetched);

    return fetched;
  }

  protected override fetchTable(rateDate: IsoDate): Promise<FxRateTable> {
    const cached = this.tables.get(rateDate);
    if (cached !== undefined) {
      return cached;
    }
    const fetched = super.fetchTable(rateDate);
    this.tables.set(rateDate, fetched);

    return fetched;
  }

  protected override fetchRates(from: IsoDate, to: IsoDate): Promise<FxRate[]> {
    const range = `${from}/${to}`;
    const cached = this.ranges.get(range);
    if (cached !== undefined) {
      return cached;
    }
    const fetched = super.fetchRates(from, to);
    this.ranges.set(range, fetched);

    return fetched;
  }
}
