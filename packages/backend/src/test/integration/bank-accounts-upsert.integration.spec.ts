import { uuidv7 } from 'uuidv7';
import { randomUUID } from 'node:crypto';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BankAccountId, BankConnectionId, HouseholdId, UserId } from '@power-budget/core';
import * as schema from '../../../drizzle/schema.js';
import type { RawBankAccount } from '../../domain/bank/entities.js';
import { runInDbScope } from '../../infrastructure/database/DbScope.js';
import { ScopedPool } from '../../infrastructure/database/ScopedPool.js';
import { DrizzleBankAccountRepository } from '../../infrastructure/bank/DrizzleBankAccountRepository.js';
import { getPool, resetState, startContainers, stopContainers } from './setup.js';

interface Member {
  readonly userId: UserId;
  readonly connectionId: BankConnectionId;
}

interface Tenant {
  readonly householdId: HouseholdId;
  readonly owner: Member;
}

let containers: Awaited<ReturnType<typeof startContainers>>;
let fixtures: Pool;
let appPool: Pool;
let db: NodePgDatabase<typeof schema>;
let repo: DrizzleBankAccountRepository;
let A: Tenant;
let B: Tenant;

async function seedMember(householdId: HouseholdId, label: string): Promise<Member> {
  const m: Member = {
    userId: UserId.of(randomUUID()),
    connectionId: BankConnectionId.of(uuidv7()),
  };
  await fixtures.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [
    m.userId,
    `${label}-${m.userId}@example.com`,
  ]);
  await fixtures.query(
    `INSERT INTO bank_connections (id, household_id, user_id, provider, bank_id)
     VALUES ($1, $2, $3, 'enable_banking', 'PL:PKO Bank Polski')`,
    [m.connectionId, householdId, m.userId],
  );

  return m;
}

async function seedTenant(label: string): Promise<Tenant> {
  const householdId = HouseholdId.of(randomUUID());
  await fixtures.query(`INSERT INTO households (id, name, base_currency) VALUES ($1, $2, 'PLN')`, [
    householdId,
    label,
  ]);
  const owner = await seedMember(householdId, label);

  return { householdId, owner };
}

function account(over: Partial<RawBankAccount> = {}): RawBankAccount {
  return {
    externalId: 'uid-1',
    name: 'Main',
    iban: 'PL00000000000000000000000001',
    currency: 'PLN',
    balanceMinor: 1000n,
    identificationHash: 'hash-1',
    ...over,
  };
}

function upsert(t: Tenant, member: Member, accounts: RawBankAccount[]): Promise<void> {
  return runInDbScope(
    { kind: 'household', householdId: t.householdId, userId: member.userId },
    () =>
      repo.upsertAll(accounts, member.connectionId, member.userId, { householdId: t.householdId }),
  );
}

interface BankAccountRow {
  id: string;
  external_id: string;
  connection_id: string;
  owner_user_id: string;
  identification_hash: string | null;
  balance: string | null;
}

async function rows(householdId: HouseholdId) {
  const r = await fixtures.query<BankAccountRow>(
    `SELECT id, external_id, connection_id, owner_user_id, identification_hash, balance_minor::text AS balance
       FROM bank_accounts WHERE household_id = $1 ORDER BY external_id`,
    [householdId],
  );

  return r.rows;
}

describe('Integration: bank account upsert by identification_hash (BNK-004 D7)', () => {
  beforeAll(async () => {
    containers = await startContainers();
    fixtures = getPool();
    appPool = ScopedPool.create({ connectionString: containers.appDatabaseUrl, max: 1 }, null);
    db = drizzle(appPool, { schema });
    repo = new DrizzleBankAccountRepository(db);
  });

  beforeEach(async () => {
    await resetState();
    A = await seedTenant('alice');
    B = await seedTenant('bob');
  });

  afterAll(async () => {
    await appPool?.end();
    await stopContainers();
  });

  it('keeps the account id on re-consent: a new session uid updates the row', async () => {
    await upsert(A, A.owner, [account()]);
    const [first] = await rows(A.householdId);

    await upsert(A, A.owner, [account({ externalId: 'uid-2', balanceMinor: 2500n })]);

    const after = await rows(A.householdId);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: first?.id, external_id: 'uid-2', balance: '2500' });
  });

  it('isolates tenants: the same identification_hash in two households are two rows', async () => {
    await upsert(A, A.owner, [account({ balanceMinor: 111n })]);
    await upsert(B, B.owner, [account({ balanceMinor: 222n })]);

    const a = await rows(A.householdId);
    const b = await rows(B.householdId);
    expect(a.map((r) => r.balance)).toEqual(['111']);
    expect(b.map((r) => r.balance)).toEqual(['222']);
    expect(a[0]?.id).not.toBe(b[0]?.id);
    expect(a[0]?.owner_user_id).toBe(A.owner.userId);
    expect(b[0]?.owner_user_id).toBe(B.owner.userId);
  });

  it('does not move an account first connected by another household member', async () => {
    const second = await seedMember(A.householdId, 'alice2');
    await upsert(A, A.owner, [account()]);

    await upsert(A, second, [account({ externalId: 'uid-x', balanceMinor: 9n })]);

    const after = await rows(A.householdId);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      external_id: 'uid-1',
      owner_user_id: A.owner.userId,
      connection_id: A.owner.connectionId,
      balance: '1000',
    });
  });

  it('upserts several accounts of one session, one row per hash', async () => {
    await upsert(A, A.owner, [
      account({ externalId: 'u-thb', identificationHash: 'h-thb', currency: 'THB' }),
      account({ externalId: 'u-pln', identificationHash: 'h-pln' }),
    ]);
    await upsert(A, A.owner, [
      account({ externalId: 'u-thb2', identificationHash: 'h-thb', currency: 'THB' }),
      account({ externalId: 'u-pln2', identificationHash: 'h-pln' }),
    ]);

    expect((await rows(A.householdId)).map((r) => r.external_id)).toEqual(['u-pln2', 'u-thb2']);
  });

  it('keeps the (connection, external id) identity for accounts without a hash', async () => {
    const legacy = account({ identificationHash: null, externalId: 'gc-1' });
    await upsert(A, A.owner, [legacy]);
    await upsert(A, A.owner, [{ ...legacy, balanceMinor: 7n }]);
    await upsert(A, A.owner, [{ ...legacy, externalId: 'gc-2' }]);

    const after = await rows(A.householdId);
    expect(after.map((r) => [r.external_id, r.identification_hash])).toEqual([
      ['gc-1', null],
      ['gc-2', null],
    ]);
    expect(after[0]?.balance).toBe('7');
  });

  it('keeps one row when two legacy upserts of the same identity run concurrently', async () => {
    const concurrentPool = ScopedPool.create(
      { connectionString: containers.appDatabaseUrl, max: 4 },
      null,
    );
    const concurrentRepo = new DrizzleBankAccountRepository(drizzle(concurrentPool, { schema }));
    const legacy = account({ identificationHash: null, externalId: 'gc-race' });
    try {
      for (let round = 0; round < 5; round += 1) {
        const roundAccount = { ...legacy, externalId: `gc-race-${round}` };
        await Promise.all(
          [1n, 2n].map((balanceMinor) =>
            runInDbScope(
              { kind: 'household', householdId: A.householdId, userId: A.owner.userId },
              () =>
                concurrentRepo.upsertAll(
                  [{ ...roundAccount, balanceMinor }],
                  A.owner.connectionId,
                  A.owner.userId,
                  { householdId: A.householdId },
                ),
            ),
          ),
        );
      }
    } finally {
      await concurrentPool.end();
    }

    expect((await rows(A.householdId)).map((r) => r.external_id)).toEqual([
      'gc-race-0',
      'gc-race-1',
      'gc-race-2',
      'gc-race-3',
      'gc-race-4',
    ]);
  });

  it('migration 0026 replaced bank_accounts_external_unique with a legacy-only partial key', async () => {
    const r = await fixtures.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'bank_accounts' AND indexname LIKE '%unique' ORDER BY indexname`,
    );

    expect(r.rows.map((x: { indexname: string }) => x.indexname)).toEqual([
      'bank_accounts_identification_hash_unique',
      'bank_accounts_legacy_external_unique',
    ]);
    expect(r.rows[1]?.indexdef).toContain('WHERE (identification_hash IS NULL)');
  });

  it('F4: stores a rejected row once by fingerprint, a repeat only raises its count', async () => {
    await upsert(A, A.owner, [account()]);
    const [stored] = await rows(A.householdId);
    const accountId = BankAccountId.of(stored?.id ?? '');
    const scope = { householdId: A.householdId };
    const bad = { index: 0, reason: 'bad amount', fingerprint: 'fp-1' };
    const record = (at: string) =>
      runInDbScope({ kind: 'household', householdId: A.householdId, userId: A.owner.userId }, () =>
        repo.recordIgnoredRows(accountId, [bad], new Date(at), scope),
      );

    const first = await record('2026-11-10T06:00:00Z');
    const repeat = await record('2026-11-10T12:00:00Z');

    const r = await fixtures.query<{ ignored_rows: unknown }>(
      'SELECT ignored_rows FROM bank_accounts WHERE id = $1',
      [accountId],
    );
    const fingerprints = await runInDbScope(
      { kind: 'household', householdId: A.householdId, userId: A.owner.userId },
      () => repo.ignoredFingerprints(accountId, scope),
    );
    expect(fingerprints).toEqual(new Set(['fp-1']));
    expect([first, repeat]).toEqual([1, 0]);
    expect(r.rows[0]?.ignored_rows).toEqual({
      'fp-1': {
        reason: 'bad amount',
        firstSeenAt: '2026-11-10T06:00:00.000Z',
        lastSeenAt: '2026-11-10T12:00:00.000Z',
        count: 2,
      },
    });
  });

  it('F8: an upsert without a balance keeps the stored one (hashed and legacy accounts)', async () => {
    await upsert(A, A.owner, [
      account({ balanceMinor: 700n }),
      account({ externalId: 'legacy-1', identificationHash: undefined, balanceMinor: 800n }),
    ]);

    await upsert(A, A.owner, [
      account({ balanceMinor: null }),
      account({ externalId: 'legacy-1', identificationHash: undefined, balanceMinor: null }),
    ]);

    const after = await rows(A.householdId);
    expect(after.map((r) => r.balance).sort()).toEqual(['700', '800']);
  });

  it('F14: a first-seen account without a fetched balance is stored and listed as unknown, not 0', async () => {
    await upsert(A, A.owner, [
      account({ balanceMinor: null }),
      account({ externalId: 'legacy-1', identificationHash: undefined, balanceMinor: null }),
    ]);

    expect((await rows(A.householdId)).map((r) => r.balance)).toEqual([null, null]);
    const listed = await runInDbScope(
      { kind: 'household', householdId: A.householdId, userId: A.owner.userId },
      () => repo.listByConnection(A.owner.connectionId, { householdId: A.householdId }),
    );
    expect(listed.map((a) => a.balanceMinor)).toEqual([null, null]);
  });

  it('F12: stores, returns and clears the fetch cursor of an account', async () => {
    await upsert(A, A.owner, [account()]);
    const scope = { householdId: A.householdId };
    const [row] = await rows(A.householdId);
    const id = BankAccountId.of(row?.id ?? '');
    const inScope = <T>(fn: () => Promise<T>): Promise<T> =>
      runInDbScope({ kind: 'household', householdId: A.householdId, userId: A.owner.userId }, fn);

    expect(await inScope(() => repo.fetchCursor(id, scope))).toBeNull();
    await inScope(() => repo.saveFetchCursor(id, { key: 'k4', dateFrom: '2026-11-01' }, scope));
    expect(await inScope(() => repo.fetchCursor(id, scope))).toEqual({
      key: 'k4',
      dateFrom: '2026-11-01',
    });
    await inScope(() => repo.saveFetchCursor(id, null, scope));
    expect(await inScope(() => repo.fetchCursor(id, scope))).toBeNull();
  });
});
