import { Inject } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { uuidv7 } from 'uuidv7';
import { AuthMethodId, type UserId } from '@power-budget/core';
import type { AuthMethodRepository } from '../../domain/auth/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import * as schema from '../../../drizzle/schema.js';

const GOOGLE = 'google';

export class DrizzleAuthMethodRepository implements AuthMethodRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async findUserIdByGoogleSubject(subject: string): Promise<UserId | null> {
    const rows = await this.db
      .select({ userId: schema.authMethods.userId })
      .from(schema.authMethods)
      .where(
        and(eq(schema.authMethods.kind, GOOGLE), eq(schema.authMethods.providerSubject, subject)),
      );

    return rows[0] ? rows[0].userId : null;
  }

  async findGoogleSubjectOfUser(userId: UserId): Promise<string | null> {
    const rows = await this.db
      .select({ subject: schema.authMethods.providerSubject })
      .from(schema.authMethods)
      .where(and(eq(schema.authMethods.kind, GOOGLE), eq(schema.authMethods.userId, userId)));

    return rows[0] ? rows[0].subject : null;
  }

  async linkGoogle(userId: UserId, subject: string): Promise<void> {
    await this.db
      .insert(schema.authMethods)
      .values({ id: AuthMethodId.of(uuidv7()), userId, kind: GOOGLE, providerSubject: subject })
      .onConflictDoNothing();
  }
}
