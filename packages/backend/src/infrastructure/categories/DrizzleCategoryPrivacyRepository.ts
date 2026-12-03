import { Inject } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CategoryId, HouseholdId, UserId } from '@power-budget/core';
import type { CategoryPrivacyRepository, HouseholdScope } from '../../domain/categories/ports.js';
import type { CategoryPrivacy, CategoryPrivacyLevel } from '../../domain/categories/entities.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import { isoDateTimeOf, oneOf } from '../database/row-values.js';
import * as schema from '../../../drizzle/schema.js';

const LEVELS: readonly CategoryPrivacyLevel[] = ['full_detail', 'total_with_counts', 'total_only'];

export class DrizzleCategoryPrivacyRepository implements CategoryPrivacyRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async listByHousehold(scope: HouseholdScope): Promise<CategoryPrivacy[]> {
    const rows = await this.db
      .select()
      .from(schema.categoryPrivacy)
      .where(eq(schema.categoryPrivacy.householdId, scope.householdId));

    return rows.map((row) => this.toEntity(row));
  }

  /**
   * The row is keyed by household, category and owner, so a write can only ever
   * touch the owner's own level (the RLS policies of migration 0033 enforce the
   * same for the request's user).
   */
  async set(
    categoryId: CategoryId,
    level: CategoryPrivacyLevel,
    ownerUserId: UserId,
    scope: HouseholdScope,
  ): Promise<void> {
    const now = new Date();
    await this.db
      .insert(schema.categoryPrivacy)
      .values({ categoryId, householdId: scope.householdId, ownerUserId, level, updatedAt: now })
      .onConflictDoUpdate({
        target: [
          schema.categoryPrivacy.householdId,
          schema.categoryPrivacy.categoryId,
          schema.categoryPrivacy.ownerUserId,
        ],
        set: { level, updatedAt: now },
      });
  }

  private toEntity(row: typeof schema.categoryPrivacy.$inferSelect): CategoryPrivacy {
    return {
      categoryId: CategoryId.of(row.categoryId),
      householdId: HouseholdId.of(row.householdId),
      level: oneOf(LEVELS, row.level, 'category privacy level'),
      ownerUserId: UserId.of(row.ownerUserId),
      updatedAt: isoDateTimeOf(row.updatedAt),
    };
  }
}
