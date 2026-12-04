import { Inject } from '@nestjs/common';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { HouseholdId, PlanId, PlannedItemId } from '@power-budget/core';
import type {
  OverBudgetEpisode,
  OverBudgetEpisodeRepository,
  PendingOverBudgetPlan,
} from '../../domain/notifications/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleOverBudgetEpisodeRepository implements OverBudgetEpisodeRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async listByPlan(
    planId: PlanId,
    scope: { readonly householdId: HouseholdId },
  ): Promise<OverBudgetEpisode[]> {
    return this.db
      .select({
        plannedItemId: schema.plannedItems.id,
        episode: schema.plannedItems.overBudgetEpisode,
        pending: schema.plannedItems.overBudgetEvaluationPending,
      })
      .from(schema.plannedItems)
      .where(
        and(
          eq(schema.plannedItems.planId, planId),
          eq(schema.plannedItems.householdId, scope.householdId),
        ),
      );
  }

  async markEvaluated(
    plannedItemId: PlannedItemId,
    episode: number,
    scope: { readonly householdId: HouseholdId },
  ): Promise<void> {
    await this.db
      .update(schema.plannedItems)
      .set({ overBudgetEvaluationPending: false })
      .where(
        and(
          eq(schema.plannedItems.id, plannedItemId),
          eq(schema.plannedItems.householdId, scope.householdId),
          eq(schema.plannedItems.overBudgetEpisode, episode),
          eq(schema.plannedItems.overBudgetEvaluationPending, true),
        ),
      );
  }

  async findPendingPlans(limit: number, after: PlanId | null): Promise<PendingOverBudgetPlan[]> {
    const pending = and(
      eq(schema.plannedItems.overBudgetEvaluationPending, true),
      isNull(schema.plans.archivedAt),
    );

    return this.db
      .selectDistinct({
        planId: schema.plannedItems.planId,
        householdId: schema.plannedItems.householdId,
      })
      .from(schema.plannedItems)
      .innerJoin(schema.plans, eq(schema.plans.id, schema.plannedItems.planId))
      .where(after === null ? pending : and(pending, gt(schema.plannedItems.planId, after)))
      .orderBy(asc(schema.plannedItems.planId))
      .limit(limit);
  }
}
