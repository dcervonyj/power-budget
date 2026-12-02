import { Inject } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { NotificationEventId, UserId } from '@power-budget/core';
import type { NewHousehold, NewVerification } from '../../domain/auth/entities.js';
import type { EmailVerificationTokenRepository } from '../../domain/auth/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import {
  ensureOwnHousehold,
  insertVerification,
  lockUser,
  type AuthTransaction,
} from './verification-rows.js';
import * as schema from '../../../drizzle/schema.js';

export class DrizzleEmailVerificationTokenRepository implements EmailVerificationTokenRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async replaceForUser(
    userId: UserId,
    verification: NewVerification,
  ): Promise<NotificationEventId | null> {
    return this.db.transaction(this.issue.bind(this, userId, verification));
  }

  async find(tokenHash: string): Promise<{ userId: UserId } | null> {
    const rows = await this.db
      .select({ userId: schema.emailVerificationTokens.userId })
      .from(schema.emailVerificationTokens)
      .where(this.liveToken(tokenHash));

    return rows[0] ?? null;
  }

  async consumeAndVerify(
    tokenHash: string,
    at: Date,
    household: NewHousehold,
  ): Promise<{ userId: UserId } | null> {
    return this.db.transaction(this.spendAndVerify.bind(this, tokenHash, at, household));
  }

  private async spendAndVerify(
    tokenHash: string,
    at: Date,
    household: NewHousehold,
    tx: AuthTransaction,
  ): Promise<{ userId: UserId } | null> {
    // Lock order: the user row first, then the token row (see lockUser), the order a resend
    // takes. The token is read unlocked only to learn whose row to lock.
    const owner = await tx
      .select({ userId: schema.emailVerificationTokens.userId })
      .from(schema.emailVerificationTokens)
      .where(this.liveToken(tokenHash));
    if (owner[0] === undefined) {
      return null;
    }
    await lockUser(tx, owner[0].userId);

    // DELETE ... RETURNING: the row goes to exactly one caller (a resend that replaced it
    // while we waited for the user lock leaves nothing to delete). It lives in the same
    // transaction as the verification, so a failure below gives the token back.
    const rows = await tx
      .delete(schema.emailVerificationTokens)
      .where(this.liveToken(tokenHash))
      .returning({ userId: schema.emailVerificationTokens.userId });
    const row = rows[0];
    if (row === undefined) {
      return null;
    }

    // Nothing to stamp when the owner already verified another way (magic link, Google).
    await tx
      .update(schema.users)
      .set({ emailVerifiedAt: at, updatedAt: at })
      .where(and(eq(schema.users.id, row.userId), isNull(schema.users.emailVerifiedAt)));
    await ensureOwnHousehold(tx, row.userId, household, at);

    return { userId: row.userId };
  }

  private liveToken(tokenHash: string): ReturnType<typeof and> {
    return and(
      eq(schema.emailVerificationTokens.tokenHash, tokenHash),
      gt(schema.emailVerificationTokens.expiresAt, new Date()),
    );
  }

  private async issue(
    userId: UserId,
    verification: NewVerification,
    tx: AuthTransaction,
  ): Promise<NotificationEventId | null> {
    return insertVerification(tx, userId, verification);
  }
}
