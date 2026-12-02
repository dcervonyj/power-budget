import 'reflect-metadata';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { uuidv7 } from 'uuidv7';
import { BankAccountId, BankConnectionId, HouseholdId } from '@power-budget/core';
import { getDb, resetState, startContainers, stopContainers } from './setup.js';
import { insertTestHousehold, insertTestUser } from './test-helpers.js';
import * as schema from '../../../drizzle/schema.js';
import { DrizzleBankFetchLedgerRepository } from '../../infrastructure/bank/DrizzleBankFetchLedgerRepository.js';
import type { FetchLedgerEntry } from '../../domain/bank/fetch-ledger.js';

const HOUR_MS = 3600 * 1000;
const DAY0 = Date.parse('2026-11-10T00:00:00Z');

describe('DrizzleBankFetchLedgerRepository against real Postgres (BNK-006)', () => {
  let ledger: DrizzleBankFetchLedgerRepository;
  let base: Omit<FetchLedgerEntry, 'at'>;

  beforeAll(async () => {
    await startContainers();
  });

  afterAll(async () => {
    await stopContainers();
  });

  beforeEach(async () => {
    await resetState();
    const user = await insertTestUser(getDb());
    const household = await insertTestHousehold(getDb());
    const connectionId = BankConnectionId.of(uuidv7());
    const accountId = BankAccountId.of(uuidv7());
    await getDb().insert(schema.bankConnections).values({
      id: connectionId,
      householdId: household.id,
      userId: user.id,
      provider: 'in_memory',
      bankId: 'test-bank',
      encryptedConsent: 'enc',
      status: 'active',
    });
    await getDb().insert(schema.bankAccounts).values({
      id: accountId,
      householdId: household.id,
      ownerUserId: user.id,
      connectionId,
      externalId: 'ext-1',
      name: 'Main',
      currency: 'PLN',
    });
    ledger = new DrizzleBankFetchLedgerRepository(getDb());
    base = {
      householdId: HouseholdId.of(household.id),
      accountId,
      connectionId,
      callKind: 'transactions',
      attended: false,
      httpStatus: null,
      errorCode: null,
      syncRunId: null,
    };
  });

  function entry(hours: number, overrides: Partial<FetchLedgerEntry> = {}): FetchLedgerEntry {
    return { ...base, at: new Date(DAY0 + hours * HOUR_MS), ...overrides };
  }

  it('grants the 4th unattended call in 24 h and refuses the 5th', async () => {
    const granted: boolean[] = [];
    for (const hour of [6, 12, 18, 23, 23.5]) {
      granted.push((await ledger.reserveUnattended(entry(hour))).granted);
    }

    expect(granted).toEqual([true, true, true, true, false]);
  });

  it('uses a rolling window across midnight', async () => {
    for (const hour of [6, 12, 18, 23]) {
      await ledger.reserveUnattended(entry(hour));
    }

    expect((await ledger.reserveUnattended(entry(24.5))).granted).toBe(false);
    expect((await ledger.reserveUnattended(entry(30.1))).granted).toBe(true);
  });

  it('never grants more than 4 when workers race for the same account', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => ledger.reserveUnattended(entry(6))),
    );

    expect(results.filter((r) => r.granted)).toHaveLength(4);
  });

  it('keeps attended calls out of the unattended count', async () => {
    for (let i = 0; i < 6; i += 1) {
      await ledger.record(entry(6, { attended: true }));
    }

    expect((await ledger.reserveUnattended(entry(7))).granted).toBe(true);
  });

  it('cools an account down for 6 h after a rate-limit answer', async () => {
    const first = await ledger.reserveUnattended(entry(6));
    if (!first.granted) {
      throw new Error('expected the first call to be granted');
    }
    await ledger.recordOutcome(first.id, 429, 'rate_limited');

    expect(await ledger.reserveUnattended(entry(11))).toEqual({
      granted: false,
      reason: 'cooling_down',
    });
    expect((await ledger.reserveUnattended(entry(12.1))).granted).toBe(true);
  });

  it('F1: balance and transaction call kinds share one quota per account', async () => {
    const kinds = ['balances', 'transactions', 'balances', 'transactions', 'balances'] as const;
    const granted: boolean[] = [];
    for (const callKind of kinds) {
      granted.push((await ledger.reserveUnattended(entry(6, { callKind }))).granted);
    }

    expect(granted).toEqual([true, true, true, true, false]);
  });

  it('F7: a released reservation gives its slot back', async () => {
    const ids: string[] = [];
    for (const hour of [6, 7, 8, 9]) {
      const r = await ledger.reserveUnattended(entry(hour));
      if (r.granted) {
        ids.push(r.id);
      }
    }
    expect((await ledger.reserveUnattended(entry(10))).granted).toBe(false);

    await ledger.release(ids.slice(0, 2));

    expect((await ledger.reserveUnattended(entry(10))).granted).toBe(true);
    expect((await ledger.reserveUnattended(entry(10))).granted).toBe(true);
    expect((await ledger.reserveUnattended(entry(10))).granted).toBe(false);
  });
});
