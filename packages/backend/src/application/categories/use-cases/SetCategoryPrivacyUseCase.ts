import type { CategoryId, HouseholdId, UserId } from '@power-budget/core';
import type { CategoryPrivacyLevel, CategoryView } from '../../../domain/categories/entities.js';
import type {
  CategoryPrivacyRepository,
  CategoryRepository,
  HouseholdScope,
} from '../../../domain/categories/ports.js';
import type { AuditLogger } from '../../../domain/audit/ports.js';
import { toCategoryViews } from '../category-views.js';

export interface SetCategoryPrivacyInput {
  readonly categoryId: CategoryId;
  /** The member whose transactions the level applies to. */
  readonly ownerUserId: UserId;
  readonly level: CategoryPrivacyLevel;
  /** The caller. */
  readonly userId: UserId;
  readonly householdId: HouseholdId;
}

/**
 * Sets what the rest of the household sees of a member's own transactions in a
 * category (PRIV-001). Only the member can set their own level: a request for
 * another member's level is refused, so nobody can widen what a partner shares.
 * Seeded categories are allowed: the row belongs to the household and the owner.
 */
export class SetCategoryPrivacyUseCase {
  constructor(
    private readonly categoryRepo: CategoryRepository,
    private readonly privacyRepo: CategoryPrivacyRepository,
    private readonly auditLogger: AuditLogger,
  ) {}

  async execute(input: SetCategoryPrivacyInput): Promise<CategoryView> {
    if (input.ownerUserId !== input.userId) {
      throw new Error(
        'CATEGORY_PRIVACY_NOT_OWNER: Only the member can set the privacy of their own transactions',
      );
    }
    const scope: HouseholdScope = { householdId: input.householdId };
    const category = await this.categoryRepo.findById(input.categoryId, scope);
    if (category === null) {
      throw new Error(`CATEGORY_NOT_FOUND: Category ${input.categoryId} not found`);
    }

    await this.privacyRepo.set(category.id, input.level, input.userId, scope);
    await this.auditLogger.log({
      householdId: input.householdId,
      actorId: input.userId,
      action: 'CATEGORY_PRIVACY_SET',
      subjectType: 'Category',
      subjectId: category.id,
      meta: { level: input.level },
    });

    const privacy = await this.privacyRepo.listByHousehold(scope);
    const [view] = toCategoryViews([category], privacy, input.userId);
    if (view === undefined) {
      throw new Error(`CATEGORY_NOT_FOUND: Category ${input.categoryId} not found`);
    }

    return view;
  }
}
