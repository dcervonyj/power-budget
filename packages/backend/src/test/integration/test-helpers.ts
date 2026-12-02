import { Pool, type PoolClient } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import * as schema from '../../../drizzle/schema.js';
import { getPool } from './setup.js';

/**
 * Creates an isolated DB transaction for a test, then rolls it back.
 * Use in beforeEach/afterEach for true test isolation without truncating tables.
 */
export async function withRollbackTransaction(
  pool: Pool,
  fn: (db: NodePgDatabase<typeof schema>) => Promise<void>,
): Promise<void> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const db = drizzle(client, { schema });
    await fn(db);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** Shape of a database-generated uuid, for ids a spec cannot know in advance. */
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An ISO-8601 UTC timestamp as the API serialises it. */
export const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** Shape of a signed JWT: three base64url segments. */
export const JWT_PATTERN = /^[\w-]+\.[\w-]+\.[\w-]+$/;

/** The `householdId` claim of an access token, or null for a user without a household. */
export function householdIdFromAccessToken(accessToken: string): string | null {
  const payload = accessToken.split('.')[1] ?? '';
  const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (typeof claims !== 'object' || claims === null) {
    throw new Error('The access token payload is not an object');
  }
  const householdId: unknown = Reflect.get(claims, 'householdId');
  if (typeof householdId === 'string' || householdId === null) {
    return householdId;
  }

  throw new Error('The access token has no householdId claim');
}

export function makeUserId(): string {
  return crypto.randomUUID();
}

export function makeHouseholdId(): string {
  return crypto.randomUUID();
}

export function makePlanId(): string {
  return crypto.randomUUID();
}

export interface TestUser {
  id: string;
  email: string;
  displayName: string;
}

export interface TestHousehold {
  id: string;
  name: string;
  baseCurrency: string;
}

export async function insertTestUser(
  db: NodePgDatabase<typeof schema>,
  overrides: Partial<TestUser> = {},
): Promise<TestUser> {
  const id = makeUserId();
  const user: TestUser = {
    id,
    // Unique per user: a millisecond timestamp collided when two users were inserted back to back.
    email: `test-${id}@example.com`,
    displayName: 'Test User',
    ...overrides,
  };

  await db.insert(schema.users).values({
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    defaultLocale: 'en',
    passwordHash: null,
    emailVerifiedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  return user;
}

export async function insertTestHousehold(
  db: NodePgDatabase<typeof schema>,
  overrides: Partial<TestHousehold> = {},
): Promise<TestHousehold> {
  const household: TestHousehold = {
    id: makeHouseholdId(),
    name: 'Test Household',
    baseCurrency: 'PLN',
    ...overrides,
  };

  await db.insert(schema.households).values({
    id: household.id,
    name: household.name,
    baseCurrency: household.baseCurrency,
    createdAt: new Date(),
  });

  return household;
}

/**
 * Registers a password user, follows the emailed verification link and returns the response of
 * their first login, shaped like the pre-AUTH-002 register response (`{ userId, accessToken,
 * refreshToken }`): registration now only creates an unverified account, and password login
 * needs a verified email. The link's raw token is read from the queued mail's payload.
 */
export async function registerVerified(
  app: Pick<NestFastifyApplication, 'inject'>,
  payload: { email: string; password: string; locale?: string },
): Promise<LightMyRequestResponse> {
  const registered = await app.inject({ method: 'POST', url: '/auth/register', payload });
  if (registered.statusCode !== 201) {
    return registered;
  }
  const mail = await getPool().query<{ payload: { link: string } }>(
    `SELECT payload FROM notifications_outbox
     WHERE kind = 'email_verification'
       AND recipient_user_id IN (SELECT id FROM users WHERE lower(email) = $1)`,
    [payload.email.toLowerCase()],
  );
  const token = new URL(mail.rows[0]?.payload.link ?? '').searchParams.get('token');
  const verified = await app.inject({
    method: 'POST',
    url: '/auth/verify-email',
    payload: { token, password: payload.password },
  });
  if (verified.statusCode !== 204) {
    return verified;
  }
  // The registration queued a verification mail; this helper stands in for the user following
  // it, so drop it and keep specs that count captured mail (invites, ...) about their own mail.
  await getPool().query(
    `DELETE FROM notifications_outbox
     WHERE kind = 'email_verification'
       AND recipient_user_id IN (SELECT id FROM users WHERE lower(email) = $1)`,
    [payload.email.toLowerCase()],
  );
  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email: payload.email, password: payload.password },
  });
  if (login.statusCode !== 201) {
    return login;
  }

  return login;
}
