import { Inject } from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { UserId } from '@power-budget/core';
import type { EmailVerificationTokenRepository } from '../../domain/auth/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleEmailVerificationTokenRepository implements EmailVerificationTokenRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async replaceForUser(token: {
    tokenHash: string;
    userId: UserId;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.emailVerificationTokens)
        .where(eq(schema.emailVerificationTokens.userId, token.userId));
      await tx.insert(schema.emailVerificationTokens).values({
        tokenHash: token.tokenHash,
        userId: token.userId,
        expiresAt: token.expiresAt,
        createdAt: new Date(),
      });
    });
  }

  async consume(tokenHash: string): Promise<{ userId: UserId } | null> {
    // DELETE ... RETURNING: the row goes to exactly one caller.
    const rows = await this.db
      .delete(schema.emailVerificationTokens)
      .where(
        and(
          eq(schema.emailVerificationTokens.tokenHash, tokenHash),
          gt(schema.emailVerificationTokens.expiresAt, new Date()),
        ),
      )
      .returning({ userId: schema.emailVerificationTokens.userId });
    const row = rows[0];

    return row === undefined ? null : { userId: row.userId };
  }
}
