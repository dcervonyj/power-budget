import { SyncRunId } from '@power-budget/core';
import { uuidv7 } from 'uuidv7';
import { Inject } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { BankConnectionId } from '@power-budget/core';
import type { SyncRunRepository, SyncRunStartOptions } from '../../domain/bank/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleSyncRunRepository implements SyncRunRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async start(connectionId: BankConnectionId, options: SyncRunStartOptions): Promise<SyncRunId> {
    const id = SyncRunId.of(uuidv7());
    await this.db.insert(schema.syncRuns).values({
      id,
      connectionId,
      status: 'running',
      trigger: options.trigger,
      attended: options.attended,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return id;
  }

  async finish(
    id: SyncRunId,
    result: { ok: boolean; fetched: number; error?: string; watermarkAt?: Date },
  ): Promise<void> {
    await this.db
      .update(schema.syncRuns)
      .set({
        status: result.ok ? 'success' : 'failed',
        lastSuccessfulAt: result.ok ? (result.watermarkAt ?? new Date()) : null,
        fetched: result.fetched,
        errorMessage: result.error ?? null,
        updatedAt: new Date(),
      })
      .where(eq(schema.syncRuns.id, id));
  }

  async lastSuccessfulAt(connectionId: BankConnectionId): Promise<Date | null> {
    const rows = await this.db
      .select({ lastSuccessfulAt: schema.syncRuns.lastSuccessfulAt })
      .from(schema.syncRuns)
      .where(
        and(eq(schema.syncRuns.connectionId, connectionId), eq(schema.syncRuns.status, 'success')),
      )
      .orderBy(desc(schema.syncRuns.lastSuccessfulAt))
      .limit(1);

    return rows[0]?.lastSuccessfulAt ?? null;
  }
}
