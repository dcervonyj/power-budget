import type { CategoryId, UserId } from '@power-budget/core';
import type { Category, CategoryPrivacy, CategoryView } from '../../domain/categories/entities.js';
import { DEFAULT_CATEGORY_PRIVACY } from '../../domain/categories/entities.js';

/**
 * Joins categories with the level `ownerUserId` set for their own transactions
 * (default `total_only`). Other members' rows are left out: a member reads and
 * changes only their own level.
 */
export function toCategoryViews(
  categories: readonly Category[],
  privacy: readonly CategoryPrivacy[],
  ownerUserId: UserId,
): CategoryView[] {
  const levels = new Map<CategoryId, CategoryPrivacy['level']>();
  for (const row of privacy) {
    if (row.ownerUserId === ownerUserId) {
      levels.set(row.categoryId, row.level);
    }
  }

  return categories.map((category) => ({
    ...category,
    privacy: levels.get(category.id) ?? DEFAULT_CATEGORY_PRIVACY,
  }));
}
