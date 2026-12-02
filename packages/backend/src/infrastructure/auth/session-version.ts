import { Global, Inject, Module } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { UserId } from '@power-budget/core';
import { DRIZZLE_DB, DatabaseModule } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export const SESSION_VERSION_READER = 'SESSION_VERSION_READER';

/** Reads the durable session version an access or refresh token has to match (AUTH-002). */
export interface SessionVersionReader {
  /** Null when the user no longer exists. */
  current(userId: UserId): Promise<number | null>;
}

export class DrizzleSessionVersionReader implements SessionVersionReader {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async current(userId: UserId): Promise<number | null> {
    const rows = await this.db
      .select({ sessionVersion: schema.users.sessionVersion })
      .from(schema.users)
      .where(eq(schema.users.id, userId));

    return rows[0] ? rows[0].sessionVersion : null;
  }
}

/** Global: JwtAuthGuard is instantiated in every module whose controllers use it. */
@Global()
@Module({
  imports: [DatabaseModule],
  providers: [{ provide: SESSION_VERSION_READER, useClass: DrizzleSessionVersionReader }],
  exports: [SESSION_VERSION_READER],
})
export class SessionVersionModule {}
