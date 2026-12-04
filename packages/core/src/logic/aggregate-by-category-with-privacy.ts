import type {
  Category,
  CategoryAggregate,
  TransactionSummary,
} from '../domain/categories/entities.js';
import type { CategoryPrivacyLevel } from '../domain/categories/enums.js';
import type { Transaction, Transfer } from '../domain/transactions/entities.js';
import type { UserId } from '../domain/auth/ids.js';
import type { CategoryId } from '../domain/categories/ids.js';
import type { TransactionId } from '../domain/transactions/ids.js';
import type { CurrencyCode } from '../domain/shared/currency.js';
import type { DateRange } from '../domain/shared/date-range.js';
import { Money } from '../domain/shared/money.js';
import { convertOnBookingDate, roundExact, sumActuals } from './convert-actuals.js';
import { countedTransactions } from './counted-transactions.js';
import type { FxRateHistory } from './fx-rate-history.js';

/**
 * Category ID → transaction owner → the level of detail that owner lets the
 * other members see of their own transactions in the category. Each member sets
 * only their own level; nobody can change what is shown of someone else's.
 */
export type PrivacyMap = ReadonlyMap<CategoryId, ReadonlyMap<UserId, CategoryPrivacyLevel>>;

/**
 * Pre-resolved map from transaction ID → category ID.
 * The application layer builds this by walking: transaction → mapping → planned item → category.
 */
export type TxCategoryMap = ReadonlyMap<TransactionId, CategoryId>;

/** Transaction ID → the user who owns the account it was booked on. */
export type TxOwnerMap = ReadonlyMap<TransactionId, UserId>;

/** What a partner sees of an owner's transactions the owner did not configure (PRODUCT §4.9: most private). */
export const DEFAULT_PARTNER_PRIVACY_LEVEL: CategoryPrivacyLevel = 'total_only';

export interface AggregateByCategoryParams {
  transactions: readonly Transaction[];
  /** Transaction-to-category resolution, pre-computed by the application layer. */
  txCategoryMap: TxCategoryMap;
  /** Owner of every transaction; a transaction with no known owner is treated as a partner's. */
  txOwnerMap: TxOwnerMap;
  categories: readonly Category[];
  viewerUserId: UserId;
  privacyMap: PrivacyMap;
  transfers: readonly Transfer[];
  /** Only transactions booked in this range count. */
  period: DateRange;
  /** Every total is converted into this currency. */
  baseCurrency: CurrencyCode;
  /** Each transaction converts at the rate of its own booking date. */
  fxHistory: FxRateHistory;
}

interface OwnerSplit {
  readonly own: readonly Transaction[];
  /** Other members' transactions, grouped by owner; `null` is an unknown owner. */
  readonly partners: ReadonlyMap<UserId | null, readonly Transaction[]>;
}

/** Higher shows more. */
const LEVEL_RANK: Record<CategoryPrivacyLevel, number> = {
  total_only: 0,
  total_with_counts: 1,
  full_detail: 2,
};

function mostPrivate(levels: readonly CategoryPrivacyLevel[]): CategoryPrivacyLevel {
  return levels.reduce<CategoryPrivacyLevel>(
    (lowest, level) => (LEVEL_RANK[level] < LEVEL_RANK[lowest] ? level : lowest),
    'full_detail',
  );
}

function groupByCategory(
  transactions: readonly Transaction[],
  txCategoryMap: TxCategoryMap,
): Map<CategoryId, Transaction[]> {
  const txsByCategory = new Map<CategoryId, Transaction[]>();
  for (const tx of transactions) {
    const catId = txCategoryMap.get(tx.id);
    if (catId === undefined) {
      continue;
    }
    const bucket = txsByCategory.get(catId) ?? [];
    bucket.push(tx);
    txsByCategory.set(catId, bucket);
  }

  return txsByCategory;
}

function splitByOwner(
  transactions: readonly Transaction[],
  txOwnerMap: TxOwnerMap,
  viewerUserId: UserId,
): OwnerSplit {
  const own: Transaction[] = [];
  const partners = new Map<UserId | null, Transaction[]>();
  for (const tx of transactions) {
    const owner = txOwnerMap.get(tx.id) ?? null;
    if (owner === viewerUserId) {
      own.push(tx);
    } else {
      const bucket = partners.get(owner) ?? [];
      bucket.push(tx);
      partners.set(owner, bucket);
    }
  }

  return { own, partners };
}

/**
 * The level every other member applies in a category: of those who have
 * transactions in it and of those who set a level. An unknown owner and a
 * member who set nothing are at the default (most private) level.
 */
function partnerLevels(
  partners: ReadonlyMap<UserId | null, readonly Transaction[]>,
  ownerLevels: ReadonlyMap<UserId, CategoryPrivacyLevel> | undefined,
  viewerUserId: UserId,
): Map<UserId | null, CategoryPrivacyLevel> {
  const levels = new Map<UserId | null, CategoryPrivacyLevel>();
  for (const [owner, level] of ownerLevels ?? []) {
    if (owner !== viewerUserId) {
      levels.set(owner, level);
    }
  }
  for (const owner of partners.keys()) {
    if (!levels.has(owner)) {
      levels.set(owner, DEFAULT_PARTNER_PRIVACY_LEVEL);
    }
  }

  return levels;
}

function toSummary(
  tx: Transaction,
  base: CurrencyCode,
  fxHistory: FxRateHistory,
): TransactionSummary {
  const converted = convertOnBookingDate(tx, base, fxHistory);

  // accountId intentionally absent — never leaked
  return {
    transactionId: tx.id,
    merchantName: tx.merchantName,
    description: tx.description,
    amount: converted ?? tx.amount,
    unconverted: converted === null,
    bookedAt: tx.bookedAt,
  };
}

/**
 * Aggregate transactions by category with per-owner privacy. The viewer always
 * sees their own transactions in full. A partner's transactions are shown at
 * the level that partner set for their own transactions in the category
 * (default total-only); the viewer's own setting never applies to them:
 * - full_detail:       counted and listed (accountId never included)
 * - total_with_counts: counted, not listed
 * - total_only:        only part of the total
 *
 * Totals include everyone's transactions, are converted into the base currency
 * at the rate of each booking date (summed exactly, rounded once) and are
 * signed by the category kind (refunds reduce an expense total). Transactions
 * with no rate are left out of the total and reported in `unconverted`.
 * Ignored transactions, transfers and transactions outside the period are left
 * out. Categories with no mapped transactions are included with a zero total.
 * Unmapped transactions are excluded (the caller handles the "unplanned" bucket).
 */
export function aggregateByCategoryWithPrivacy({
  transactions,
  txCategoryMap,
  txOwnerMap,
  categories,
  viewerUserId,
  privacyMap,
  transfers,
  period,
  baseCurrency,
  fxHistory,
}: AggregateByCategoryParams): CategoryAggregate[] {
  const counted = countedTransactions(transactions, transfers, period);
  const txsByCategory = groupByCategory(counted, txCategoryMap);

  return categories.map((category): CategoryAggregate => {
    const txs = txsByCategory.get(category.id) ?? [];
    const { own, partners } = splitByOwner(txs, txOwnerMap, viewerUserId);
    const levels = partnerLevels(partners, privacyMap.get(category.id), viewerUserId);
    const counted: Transaction[] = [];
    const listed: Transaction[] = [...own];
    for (const [owner, ownerTxs] of partners) {
      const ownerLevel = levels.get(owner) ?? DEFAULT_PARTNER_PRIVACY_LEVEL;
      if (ownerLevel !== 'total_only') {
        counted.push(...ownerTxs);
      }
      if (ownerLevel === 'full_detail') {
        listed.push(...ownerTxs);
      }
    }
    const level =
      levels.size === 0 ? DEFAULT_PARTNER_PRIVACY_LEVEL : mostPrivate([...levels.values()]);
    const summaries = listed.map((tx) => toSummary(tx, baseCurrency, fxHistory));
    const total = sumActuals(category.kind, txs, baseCurrency, fxHistory);

    return {
      categoryId: category.id,
      category,
      totalAmount: Money.of(roundExact(total.exact), baseCurrency),
      unconverted: total.unconverted,
      transactionCount: own.length + counted.length,
      privacyLevel: level,
      ...(summaries.length > 0 ? { transactions: summaries } : {}),
    };
  });
}
