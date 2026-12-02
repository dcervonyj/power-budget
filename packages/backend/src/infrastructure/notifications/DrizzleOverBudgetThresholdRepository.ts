import { Inject } from '@nestjs/common';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { HouseholdId } from '@power-budget/core';
import type { OverBudgetThresholdRepository } from '../../domain/notifications/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleOverBudgetThresholdRepository implements OverBudgetThresholdRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async find(householdId: HouseholdId): Promise<number[]> {
    const rows = await this.db
      .select({ thresholds: schema.households.overBudgetThresholds })
      .from(schema.households)
      .where(eq(schema.households.id, householdId));

    return rows[0] ? [...rows[0].thresholds].sort((a, b) => a - b) : [];
  }

  async save(householdId: HouseholdId, thresholds: readonly number[]): Promise<number> {
    const rows = await this.db
      .update(schema.households)
      .set({
        overBudgetThresholds: [...thresholds],
        overBudgetEvaluationPending: true,
        overBudgetSaveVersion: sql`${schema.households.overBudgetSaveVersion} + 1`,
      })
      .where(eq(schema.households.id, householdId))
      .returning({ version: schema.households.overBudgetSaveVersion });

    return rows[0]?.version ?? 0;
  }

  async saveVersion(householdId: HouseholdId): Promise<number> {
    const rows = await this.db
      .select({ version: schema.households.overBudgetSaveVersion })
      .from(schema.households)
      .where(eq(schema.households.id, householdId));

    return rows[0]?.version ?? 0;
  }

  async markEvaluated(householdId: HouseholdId, version: number): Promise<void> {
    await this.db
      .update(schema.households)
      .set({ overBudgetEvaluationPending: false })
      .where(
        and(
          eq(schema.households.id, householdId),
          eq(schema.households.overBudgetSaveVersion, version),
        ),
      );
  }

  async findPendingEvaluation(limit: number, after: HouseholdId | null): Promise<HouseholdId[]> {
    const pending = eq(schema.households.overBudgetEvaluationPending, true);
    const rows = await this.db
      .select({ id: schema.households.id })
      .from(schema.households)
      .where(after === null ? pending : and(pending, gt(schema.households.id, after)))
      .orderBy(asc(schema.households.id))
      .limit(limit);

    return rows.map((row) => row.id);
  }
}
