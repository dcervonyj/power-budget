import type { FxRate, FxRateTable } from '../domain/currency/entities.js';
import type { IsoDate } from '../domain/shared/ids.js';

const ONE_DAY_MS = 86_400_000;

/** The rate table that applies on a calendar day (a transaction's booking date). */
export interface FxRateHistory {
  tableOn(date: IsoDate): FxRateTable;
}

function daysBefore(date: IsoDate, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - days * ONE_DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function newestFirst(a: FxRate, b: FxRate): number {
  if (a.rateDate === b.rateDate) {
    return 0;
  }

  return a.rateDate < b.rateDate ? 1 : -1;
}

function groupByPair(rates: readonly FxRate[]): Map<string, FxRate[]> {
  const byPair = new Map<string, FxRate[]>();
  for (const rate of rates) {
    const pair = `${rate.baseCurrency}/${rate.quoteCurrency}`;
    const list = byPair.get(pair) ?? [];
    list.push(rate);
    byPair.set(pair, list);
  }
  for (const list of byPair.values()) {
    list.sort(newestFirst);
  }

  return byPair;
}

/**
 * The date rule for actual spending: on a given day each pair uses its latest
 * rate published on or before that day, as long as that rate is at most
 * `maxAgeDays` older (weekends and holidays reuse the previous published day).
 * A pair with no such rate is absent from that day's table.
 */
export function fxRateHistory(rates: readonly FxRate[], maxAgeDays: number): FxRateHistory {
  const byPair = groupByPair(rates);
  const tables = new Map<IsoDate, FxRateTable>();

  function build(date: IsoDate): FxRateTable {
    const oldest = daysBefore(date, maxAgeDays);
    const table = new Map<string, FxRate>();
    for (const [pair, list] of byPair) {
      const latest = list.find((rate) => rate.rateDate <= date);
      if (latest !== undefined && latest.rateDate >= oldest) {
        table.set(pair, latest);
      }
    }

    return table;
  }

  return {
    tableOn(date: IsoDate): FxRateTable {
      const cached = tables.get(date);
      if (cached !== undefined) {
        return cached;
      }
      const table = build(date);
      tables.set(date, table);

      return table;
    },
  };
}
