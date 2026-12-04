import { aggregateByCategoryWithPrivacy } from '@power-budget/core';
import type {
  Category as CoreCategory,
  CategoryId,
  CategoryPrivacyLevel,
  HouseholdId,
  PlanId,
  PlannedItemId,
  TransactionId,
  UserId,
} from '@power-budget/core';
import type { Category, CategoryPrivacy } from '../../../domain/categories/entities.js';
import type {
  CategoryPrivacyRepository,
  CategoryRepository,
} from '../../../domain/categories/ports.js';
import type { PlannedItem } from '../../../domain/plans/entities.js';
import { PlanAccess } from '../../../domain/plans/plan-access.js';
import type {
  HouseholdDashboardData,
  HouseholdScope,
  PlanActivity,
  PlanActivityReader,
  PlannedItemRepository,
  PlanRepository,
} from '../../../domain/plans/ports.js';
import { findVisiblePlan } from '../../plans/plan-lookup.js';
import type { PlanFxRatesLoader } from '../../plans/plan-fx-rates.js';

export interface GetHouseholdDashboardInput {
  readonly householdId: HouseholdId;
  readonly planId: PlanId;
  readonly viewerUserId: UserId;
  readonly asOf: Date;
}

/**
 * Per-category totals of a plan for the household view. Totals include both
 * members' transactions, converted into the plan's base currency at the rate
 * of each booking date (no rate: reported unconverted, never an error); the partner's
 * transactions are only counted or listed as far as the level the partner set
 * for their own transactions in the category allows (core
 * aggregateByCategoryWithPrivacy); the viewer's own level never applies to them.
 */
export class GetHouseholdDashboardUseCase {
  constructor(
    private readonly planRepo: PlanRepository,
    private readonly itemRepo: PlannedItemRepository,
    private readonly activityReader: PlanActivityReader,
    private readonly categoryRepo: CategoryRepository,
    private readonly privacyRepo: CategoryPrivacyRepository,
    private readonly fxRates: PlanFxRatesLoader,
  ) {}

  async execute(input: GetHouseholdDashboardInput): Promise<HouseholdDashboardData> {
    // A partner's personal plan is not visible either (PLAN_NOT_FOUND).
    const plan = await findVisiblePlan(this.planRepo, {
      planId: input.planId,
      householdId: input.householdId,
      userId: input.viewerUserId,
    });
    const baseCurrency = this.fxRates.baseCurrencyOf(plan);
    const scope: HouseholdScope = { householdId: input.householdId };
    const [items, activity, categories, privacy, fxHistory] = await Promise.all([
      this.itemRepo.listByPlan(plan.id, scope),
      this.activityReader.read({
        householdId: input.householdId,
        period: plan.period,
        personalAccountsOf: PlanAccess.personalAccountsCountedIn(plan),
      }),
      this.categoryRepo.list(scope, { includeArchived: true }),
      this.privacyRepo.listByHousehold(scope),
      this.fxRates.loadHistory(plan),
    ]);
    const plannedCategories = new Set<CategoryId>(items.map((item) => item.categoryId));

    return {
      categories: aggregateByCategoryWithPrivacy({
        transactions: activity.transactions,
        txCategoryMap: this.categoryByTransaction(activity, items),
        txOwnerMap: activity.owners,
        categories: categories
          .filter((category) => this.isShown(category, plannedCategories))
          .map((category, index) => this.toCoreCategory(category, index)),
        viewerUserId: input.viewerUserId,
        privacyMap: this.levelsByCategoryAndOwner(privacy),
        transfers: activity.transfers,
        period: plan.period,
        baseCurrency,
        fxHistory,
      }),
    };
  }

  /** Category → transaction owner → the level that owner set for themselves. */
  private levelsByCategoryAndOwner(
    privacy: readonly CategoryPrivacy[],
  ): Map<CategoryId, Map<UserId, CategoryPrivacyLevel>> {
    const result = new Map<CategoryId, Map<UserId, CategoryPrivacyLevel>>();
    for (const row of privacy) {
      const owners = result.get(row.categoryId) ?? new Map<UserId, CategoryPrivacyLevel>();
      owners.set(row.ownerUserId, row.level);
      result.set(row.categoryId, owners);
    }

    return result;
  }

  /** Transaction → category, through the mapping to one of this plan's items. */
  private categoryByTransaction(
    activity: PlanActivity,
    items: readonly PlannedItem[],
  ): Map<TransactionId, CategoryId> {
    const categoryOfItem = new Map<PlannedItemId, CategoryId>(
      items.map((item) => [item.id, item.categoryId]),
    );
    const result = new Map<TransactionId, CategoryId>();
    for (const mapping of activity.mappings) {
      const categoryId = categoryOfItem.get(mapping.plannedItemId);
      if (categoryId !== undefined) {
        result.set(mapping.transactionId, categoryId);
      }
    }

    return result;
  }

  /** Seeded and household categories; an archived one only while this plan still uses it. */
  private isShown(category: Category, plannedCategories: ReadonlySet<CategoryId>): boolean {
    return category.archivedAt === null || plannedCategories.has(category.id);
  }

  private toCoreCategory(category: Category, sortOrder: number): CoreCategory {
    return {
      id: category.id,
      householdId: category.householdId,
      name: category.name,
      kind: category.kind,
      sortOrder,
      isSystem: category.householdId === null,
      createdAt: category.createdAt,
    };
  }
}
