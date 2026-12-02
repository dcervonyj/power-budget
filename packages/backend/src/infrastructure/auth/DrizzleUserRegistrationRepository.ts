import { Inject } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { AuthMethodId, type NotificationEventId } from '@power-budget/core';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { NewUserRegistration } from '../../domain/auth/entities.js';
import type { UserRegistrationRepository } from '../../domain/auth/ports.js';
import { EmailAlreadyRegisteredError } from '../../domain/auth/errors.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import { uniqueViolationConstraint } from '../database/unique-violation.js';
import * as schema from '../../../drizzle/schema.js';

import {
  insertOwnHousehold,
  insertVerification,
  type AuthTransaction,
} from './verification-rows.js';

type Database = NodePgDatabase<typeof schema>;

/** The unique index on lower(users.email). */
const USERS_EMAIL_UNIQUE = 'users_email_unique';

/**
 * Writes a registration all or nothing (CLN-033, audit BE-BUGS-12): before, the user, the
 * household and the membership were three statements, so a failure in between left a user
 * without a household, and a concurrent duplicate surfaced as a 500.
 */
export class DrizzleUserRegistrationRepository implements UserRegistrationRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Database) {}

  async register(registration: NewUserRegistration): Promise<NotificationEventId | null> {
    try {
      return await this.db.transaction(this.insertAll.bind(this, registration));
    } catch (error) {
      throw this.translate(error);
    }
  }

  private async insertAll(
    registration: NewUserRegistration,
    tx: AuthTransaction,
  ): Promise<NotificationEventId | null> {
    const { user, household, verification } = registration;
    const now = new Date();
    await tx.insert(schema.users).values({
      id: user.id,
      email: user.email.toLowerCase(),
      displayName: user.displayName,
      defaultLocale: user.defaultLocale,
      passwordHash: user.passwordHash ?? null,
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      createdAt: now,
      updatedAt: now,
    });
    if (household !== undefined) {
      await insertOwnHousehold(tx, user.id, household, now);
    }
    if (registration.googleSubject !== undefined) {
      await tx.insert(schema.authMethods).values({
        id: AuthMethodId.of(uuidv7()),
        userId: user.id,
        kind: 'google',
        providerSubject: registration.googleSubject,
        createdAt: now,
      });
    }

    return verification === undefined ? null : insertVerification(tx, user.id, verification);
  }

  private translate(error: unknown): unknown {
    if (uniqueViolationConstraint(error) === USERS_EMAIL_UNIQUE) {
      return new EmailAlreadyRegisteredError();
    }

    return error;
  }
}
