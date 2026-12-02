import { uuidv7 } from 'uuidv7';
import { eq } from 'drizzle-orm';
import { NotificationEventId, type UserId } from '@power-budget/core';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { NewHousehold, NewVerification } from '../../domain/auth/entities.js';
import * as schema from '../../../drizzle/schema.js';

type Database = NodePgDatabase<typeof schema>;
export type AuthTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * LOCK ORDER (AUTH-002): every transaction that touches a user and that user's verification
 * tokens takes the users row first and the token rows after it. Resend, verify, register and
 * the account claim all follow it; a transaction taking them the other way round deadlocks
 * (40P01) against a concurrent resend.
 */
export async function lockUser(tx: AuthTransaction, userId: UserId): Promise<void> {
  await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .for('update');
}

/**
 * Replaces the user's open verification tokens with a new one and queues its email, inside
 * the caller's transaction (AUTH-002): a failure leaves neither a token without a mail nor a
 * mail without a token. Returns the outbox row to schedule once the transaction commits.
 */
export async function insertVerification(
  tx: AuthTransaction,
  userId: UserId,
  verification: NewVerification,
): Promise<NotificationEventId | null> {
  const now = new Date();
  // Serialise replacements per user: a second concurrent resend waits here until the first
  // commits, so its delete sees (and removes) the first token and only the newest survives.
  await lockUser(tx, userId);
  await tx
    .delete(schema.emailVerificationTokens)
    .where(eq(schema.emailVerificationTokens.userId, userId));
  await tx.insert(schema.emailVerificationTokens).values({
    tokenHash: verification.tokenHash,
    userId,
    expiresAt: verification.expiresAt,
    createdAt: now,
  });
  const queued = await tx
    .insert(schema.notificationsOutbox)
    .values({
      id: NotificationEventId.of(uuidv7()),
      householdId: null,
      recipientUserId: userId,
      kind: 'email_verification',
      dedupeKey: verification.notification.dedupeKey,
      payload: verification.notification.payload,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: schema.notificationsOutbox.id });

  return queued[0]?.id ?? null;
}

/** Gives the user a household of its own, unless it already belongs to one (AUTH-002). */
export async function ensureOwnHousehold(
  tx: AuthTransaction,
  userId: UserId,
  household: NewHousehold,
  now: Date,
): Promise<void> {
  const memberships = await tx
    .select({ householdId: schema.householdUsers.householdId })
    .from(schema.householdUsers)
    .where(eq(schema.householdUsers.userId, userId));
  if (memberships.length > 0) {
    return;
  }

  await insertOwnHousehold(tx, userId, household, now);
}

export async function insertOwnHousehold(
  tx: AuthTransaction,
  userId: UserId,
  household: NewHousehold,
  now: Date,
): Promise<void> {
  await tx.insert(schema.households).values({
    id: household.id,
    name: household.name,
    baseCurrency: household.baseCurrency,
    createdAt: now,
  });
  await tx
    .insert(schema.householdUsers)
    .values({ householdId: household.id, userId, role: 'owner', joinedAt: now });
}
