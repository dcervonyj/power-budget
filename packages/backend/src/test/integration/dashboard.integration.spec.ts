import 'reflect-metadata';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { Job } from 'bullmq';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { uuidv7 } from 'uuidv7';
import { registerVerified } from './test-helpers.js';
import {
  startContainers,
  stopContainers,
  resetState,
  getDb,
  getHouseholdLock,
  getPool,
} from './setup.js';
import { createTestApp } from './app.js';
import { HouseholdId, UserId } from '@power-budget/core';
import { PlanActualsService } from '../../application/plans/PlanActualsService.js';
import { DrizzlePlannedItemRepository } from '../../infrastructure/plans/DrizzlePlannedItemRepository.js';
import { DrizzlePlanActivityReader } from '../../infrastructure/plans/DrizzlePlanActivityReader.js';
import { DrizzleFxRateRepository } from '../../infrastructure/fx/DrizzleFxRateRepository.js';
import { PlanFxRatesLoader } from '../../application/plans/plan-fx-rates.js';
import { DrizzlePlanRepository } from '../../infrastructure/plans/DrizzlePlanRepository.js';
import { PlanActualsWeeklyDigestSummaryReader } from '../../infrastructure/notifications/PlanActualsWeeklyDigestSummaryReader.js';
import { InMemoryEmailChannel } from '../doubles/InMemoryEmailChannel.js';
import { DrizzleNotificationRepository } from '../../infrastructure/notifications/DrizzleNotificationRepository.js';
import { MjmlTemplateRenderer } from '../../infrastructure/notifications/MjmlTemplateRenderer.js';
import { DispatchNotificationProcessor } from '../../infrastructure/notifications/workers/DispatchNotificationProcessor.js';
import type { DispatchNotificationJobPayload } from '../../infrastructure/notifications/BullMQNotificationDispatchQueue.js';

const PASSWORD = 'Str0ngPass!';
const GROCERIES = '550e8400-e29b-41d4-a716-446655440000';
// A past month, so plan amounts take the FX rates of the period end (2026-09-30).
const PERIOD_START = '2026-09-01';
/**
 * EUR/PLN as published: Thursday 10 Sep, Friday 11 Sep and the period end. Nothing on the
 * weekend of 12-13 Sep, and nothing from 12 Sep to 29 Sep.
 */
const EUR_PLN_RATES: readonly (readonly [string, string])[] = [
  ['2026-09-10', '4.20'],
  ['2026-09-11', '4.30'],
  ['2026-09-30', '4.25'],
];
const TEMPLATE_DIR = join(__dirname, '../../infrastructure/notifications/templates');
const INVITE_LINK = /href="http:\/\/localhost:3000\/invite\/accept\?token=([0-9a-f]{64})"/;

interface Member {
  readonly userId: string;
  readonly householdId: string;
  readonly auth: { authorization: string };
}

interface MoneyBody {
  readonly amountMinor: string;
  readonly currency: string;
}

interface LineBody {
  readonly plannedItemId: string;
  readonly planned: MoneyBody;
  readonly actual: MoneyBody;
  readonly unconvertedActual: MoneyBody[];
  readonly unconvertedPlanned: MoneyBody | null;
}

interface DashboardBody {
  readonly baseCurrency: string;
  readonly expenseLines: LineBody[];
  readonly totalPlannedExpenses: MoneyBody;
  readonly totalActualExpenses: MoneyBody;
  readonly unplannedExpenses: MoneyBody;
  readonly unplannedIncome: MoneyBody;
  readonly net: MoneyBody;
  readonly unconvertedIncome: MoneyBody[];
  readonly unconvertedExpenses: MoneyBody[];
}

interface UnplannedBody {
  readonly items: { description: string; currency: string; unconverted: boolean }[];
}

interface CategoryBody {
  readonly categoryId: string;
  readonly privacyLevel: string;
  readonly totalAmountMinor: string;
  readonly currency: string;
  readonly transactionCount: number;
  readonly unconverted: MoneyBody[];
  readonly transactions: readonly {
    readonly transactionId: string;
    readonly merchantName: string | null;
    readonly description: string;
    readonly amountMinor: string;
    readonly currency: string;
    readonly unconverted: boolean;
    readonly bookedAt: string;
  }[];
}

/**
 * CLN-012 (audit H17-H19, H22, M2): dashboard numbers come from core
 * computePlanActuals / aggregateByCategoryWithPrivacy with an FX table, with
 * per-owner privacy, on the real AppModule (Fastify inject).
 */
describe('Plan and household dashboards (real app, 2-member household)', () => {
  let app: NestFastifyApplication;
  let anna: Member;
  let bob: Member;
  let planId: string;
  let groceriesItem: string;
  let travelItem: string;
  let annaAccount: string;
  let bobAccount: string;
  let bobGroceriesTx: string;

  beforeAll(async () => {
    await startContainers();
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetState();
    await getPool().query(
      `INSERT INTO categories (id, household_id, seed_key, name, kind)
       VALUES ($1, NULL, 'expense.groceries', 'Groceries', 'expense')`,
      [GROCERIES],
    );
    for (const [date, rate] of EUR_PLN_RATES) {
      await getPool().query(
        `INSERT INTO fx_rates (id, base, quote, rate_on_date, rate, source)
         VALUES ($1, 'EUR', 'PLN', $2, $3, 'ecb')`,
        [uuidv7(), date, rate],
      );
    }
    anna = await register('anna-d@example.com');
    bob = await partnerOf(anna, 'bob-d@example.com');
    await seedActivity();
  });

  afterAll(async () => {
    await app?.close();
    await stopContainers();
  });

  /**
   * Household plan in PLN: Groceries 1 000.00 PLN (seeded category) and Travel 100.00 EUR.
   * Anna (PLN account): groceries -200.00, refund +50.00, plus an ignored, a transfer
   * and an out-of-period transaction. Bob (private EUR account): groceries -10.00 EUR on
   * Thursday 10 Sep, unplanned taxi -20.00 EUR on Saturday 12 Sep.
   */
  async function seedActivity(): Promise<void> {
    planId = await createPlan(anna, 'household', 'PLN');
    groceriesItem = await addItem(anna, planId, GROCERIES, '100000', 'PLN');
    const travel = await createCategory(anna, 'Travel');
    travelItem = await addItem(anna, planId, travel, '10000', 'EUR');

    annaAccount = await insertAccount(anna, 'PLN');
    bobAccount = await insertAccount(bob, 'EUR');
    const buy = await insertTx(anna, annaAccount, '2026-09-05', -20000n, 'PLN', 'Market');
    const refund = await insertTx(anna, annaAccount, '2026-09-06', 5000n, 'PLN', 'Market refund');
    await insertTx(anna, annaAccount, '2026-09-07', -99900n, 'PLN', 'Ignored', true);
    const toSavings = await insertTx(anna, annaAccount, '2026-09-08', -30000n, 'PLN', 'Savings');
    await insertTx(anna, annaAccount, '2026-10-01', -7000n, 'PLN', 'Next month');
    bobGroceriesTx = await insertTx(bob, bobAccount, '2026-09-10', -1000n, 'EUR', 'Bob secret');
    await insertTx(bob, bobAccount, '2026-09-12', -2000n, 'EUR', 'Bob private taxi');

    await insertMapping(buy, groceriesItem, anna);
    await insertMapping(refund, groceriesItem, anna);
    await insertMapping(bobGroceriesTx, groceriesItem, bob);
    await getPool().query(
      `INSERT INTO transfers (id, household_id, tx_a_id, tx_b_id, marked_by)
       VALUES ($1, $2, $3, NULL, $4)`,
      [uuidv7(), anna.householdId, toSavings, anna.userId],
    );
  }

  describe('GET /plans/:id/dashboard', () => {
    it('converts each EUR transaction at the rate of its booking date, signs refunds and skips ignored, transfers and other periods', async () => {
      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      const lines = new Map(res.body.expenseLines.map((l) => [l.plannedItemId, l]));
      // -200.00 + 50.00 PLN, and Bob's -10.00 EUR at the 10 Sep rate 4.20 = 42.00 PLN
      expect(lines.get(groceriesItem)).toMatchObject({
        planned: { amountMinor: '100000', currency: 'PLN' },
        actual: { amountMinor: '19200', currency: 'PLN' },
        unconvertedActual: [],
        unconvertedPlanned: null,
      });
      // The plan amount keeps its rule: the rate of the period end, 4.25.
      expect(lines.get(travelItem)).toMatchObject({
        planned: { amountMinor: '42500', currency: 'PLN' },
        actual: { amountMinor: '0', currency: 'PLN' },
      });
      expect(res.body.totalPlannedExpenses).toEqual({ amountMinor: '142500', currency: 'PLN' });
      expect(res.body.totalActualExpenses).toEqual({ amountMinor: '19200', currency: 'PLN' });
      // Bob's unplanned taxi counts in the household total (aggregate only): 20.00 EUR booked
      // on Saturday 12 Sep takes Friday's rate 4.30 = 86.00 PLN.
      expect(res.body.unplannedExpenses).toEqual({ amountMinor: '8600', currency: 'PLN' });
      expect(res.body.unplannedIncome).toEqual({ amountMinor: '0', currency: 'PLN' });
      expect(res.body.net).toEqual({ amountMinor: '-27800', currency: 'PLN' });
      expect(res.body.unconvertedExpenses).toEqual([]);
      expect(res.body.unconvertedIncome).toEqual([]);
    });

    it('rounds a total once, from the exact sum, not per transaction', async () => {
      // 3 x 0.01 EUR at 4.30 = 0.129 PLN: 0.13 from the sum, 0.12 if each row were rounded.
      await insertTx(bob, bobAccount, '2026-09-11', -1n, 'EUR', 'Cent 1');
      await insertTx(bob, bobAccount, '2026-09-11', -1n, 'EUR', 'Cent 2');
      await insertTx(bob, bobAccount, '2026-09-11', -1n, 'EUR', 'Cent 3');

      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      expect(res.body.unplannedExpenses).toEqual({ amountMinor: '8613', currency: 'PLN' });
      expect(res.body.net).toEqual({ amountMinor: '-27813', currency: 'PLN' });
    });

    it('converts a transaction at the nearest previous published rate however old it is', async () => {
      // 25 Sep: the last rate on or before it is 11 Sep (14 days old), 4.30; 30 Sep is later.
      const late = await insertTx(bob, bobAccount, '2026-09-25', -500n, 'EUR', 'Late groceries');
      await insertMapping(late, groceriesItem, bob);
      await insertTx(bob, bobAccount, '2026-09-25', -700n, 'EUR', 'Late taxi');
      await insertTx(bob, bobAccount, '2026-09-26', 300n, 'EUR', 'Late cashback');

      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      const lines = new Map(res.body.expenseLines.map((l) => [l.plannedItemId, l]));
      expect(lines.get(groceriesItem)).toMatchObject({
        actual: { amountMinor: '21350', currency: 'PLN' },
        unconvertedActual: [],
      });
      expect(res.body.totalActualExpenses).toEqual({ amountMinor: '21350', currency: 'PLN' });
      expect(res.body.unplannedExpenses).toEqual({ amountMinor: '11610', currency: 'PLN' });
      expect(res.body.unplannedIncome).toEqual({ amountMinor: '1290', currency: 'PLN' });
      expect(res.body.unconvertedExpenses).toEqual([]);
      expect(res.body.unconvertedIncome).toEqual([]);
    });

    it('uses the latest rate published before the period when none is published inside it up to the day', async () => {
      await getPool().query(
        `INSERT INTO fx_rates (id, base, quote, rate_on_date, rate, source)
         VALUES ($1, 'EUR', 'PLN', '2026-07-15', '4.10', 'ecb')`,
        [uuidv7()],
      );
      const early = await insertTx(bob, bobAccount, '2026-09-05', -1000n, 'EUR', 'Early groceries');
      await insertMapping(early, groceriesItem, bob);

      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      const lines = new Map(res.body.expenseLines.map((l) => [l.plannedItemId, l]));
      // 10.00 EUR at 4.10 (48 days before the period) = 41.00 PLN on top of 192.00.
      expect(lines.get(groceriesItem)).toMatchObject({
        actual: { amountMinor: '23300', currency: 'PLN' },
        unconvertedActual: [],
      });
      expect(res.body.unconvertedExpenses).toEqual([]);
    });

    it('converts with a rate published more than 36,500 days before the period', async () => {
      await getPool().query(`DELETE FROM fx_rates WHERE rate_on_date >= '2026-01-01'`);
      await getPool().query(
        `INSERT INTO fx_rates (id, base, quote, rate_on_date, rate, source)
         VALUES ($1, 'EUR', 'PLN', '1900-01-02', '4.00', 'ecb')`,
        [uuidv7()],
      );
      const early = await insertTx(bob, bobAccount, '2026-09-05', -1000n, 'EUR', 'Ancient rate');
      await insertMapping(early, groceriesItem, bob);

      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      const lines = new Map(res.body.expenseLines.map((l) => [l.plannedItemId, l]));
      // Only the 1900 rate is left: 192.00 - 42.00 + 2 x 40.00 (Bob's 10.00 EUR on 5 and 10 Sep) = 230.00; the old 36,500-day limit left it unconverted.
      expect(lines.get(groceriesItem)).toMatchObject({
        actual: { amountMinor: '23000', currency: 'PLN' },
        unconvertedActual: [],
      });
      expect(res.body.unconvertedExpenses).toEqual([]);
    });

    it('leaves a transaction booked before any published rate unconverted and out of the totals', async () => {
      const early = await insertTx(bob, bobAccount, '2026-09-05', -500n, 'EUR', 'Early groceries');
      await insertMapping(early, groceriesItem, bob);
      await insertTx(bob, bobAccount, '2026-09-05', -700n, 'EUR', 'Early taxi');
      await insertTx(bob, bobAccount, '2026-09-06', 300n, 'EUR', 'Early cashback');

      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      const lines = new Map(res.body.expenseLines.map((l) => [l.plannedItemId, l]));
      expect(lines.get(groceriesItem)).toMatchObject({
        actual: { amountMinor: '19200', currency: 'PLN' },
        unconvertedActual: [{ amountMinor: '500', currency: 'EUR' }],
      });
      expect(res.body.totalActualExpenses).toEqual({ amountMinor: '19200', currency: 'PLN' });
      expect(res.body.unplannedExpenses).toEqual({ amountMinor: '8600', currency: 'PLN' });
      expect(res.body.net).toEqual({ amountMinor: '-27800', currency: 'PLN' });
      expect(res.body.unconvertedExpenses).toEqual([{ amountMinor: '1200', currency: 'EUR' }]);
      expect(res.body.unconvertedIncome).toEqual([{ amountMinor: '300', currency: 'EUR' }]);
    });

    it('stays 200 with unchanged numbers when a row is in a currency the app does not support', async () => {
      await insertTx(anna, annaAccount, '2026-09-12', -5000n, 'HUF', 'Wise pocket', true);

      const res = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);

      expect(res.status).toBe(200);
      expect(res.body.totalActualExpenses).toEqual({ amountMinor: '19200', currency: 'PLN' });
      expect(res.body.net).toEqual({ amountMinor: '-27800', currency: 'PLN' });
      expect(res.body.unconvertedExpenses).toEqual([]);
    });

    it('counts only the owner transactions as unplanned in a personal plan', async () => {
      const personal = await createPlan(anna, 'personal', 'PLN');

      const res = await get<DashboardBody>(anna, `/plans/${personal}/dashboard`);

      expect(res.status).toBe(200);
      // Anna's unmapped buy and refund belong to the household plan; nothing of Bob's shows.
      expect(res.body.unplannedExpenses).toEqual({ amountMinor: '0', currency: 'PLN' });
    });

    it.each(['USD', 'RUB'])(
      'answers 200, not 503, for a %s plan with no rates at all',
      async (base) => {
        const plan = await createPlan(anna, 'personal', base);
        const item = await addItem(anna, plan, GROCERIES, '5000', 'PLN');
        await insertTx(anna, annaAccount, '2026-09-20', -1500n, 'PLN', 'Coffee');

        const res = await get<DashboardBody>(anna, `/plans/${plan}/dashboard`);
        const list = await get<UnplannedBody>(
          anna,
          `/plans/${plan}/dashboard/unplanned?direction=expense`,
        );

        expect(res.status).toBe(200);
        expect(res.body.baseCurrency).toBe(base);
        expect(res.body.unplannedExpenses).toEqual({ amountMinor: '0', currency: base });
        expect(res.body.unconvertedExpenses).toEqual([{ amountMinor: '1500', currency: 'PLN' }]);
        expect(res.body.net).toEqual({ amountMinor: '0', currency: base });
        expect(res.body.expenseLines).toEqual([
          expect.objectContaining({
            plannedItemId: item,
            planned: { amountMinor: '0', currency: base },
            unconvertedPlanned: { amountMinor: '5000', currency: 'PLN' },
          }),
        ]);
        expect(res.body.totalPlannedExpenses).toEqual({ amountMinor: '0', currency: base });
        expect(list.status).toBe(200);
        expect(list.body.items).toEqual([
          expect.objectContaining({ description: 'Coffee', currency: 'PLN', unconverted: true }),
        ]);
      },
    );
  });

  describe('GET /households/:id/dashboard', () => {
    it('includes the seeded category and shows the partner only as an aggregate', async () => {
      const res = await get<{ categories: CategoryBody[] }>(
        anna,
        `/households/${anna.householdId}/dashboard?planId=${planId}`,
      );

      expect(res.status).toBe(200);
      expect(res.raw).not.toContain('Bob secret');
      const groceries = res.body.categories.find((c) => c.categoryId === GROCERIES);
      expect(groceries).toEqual({
        categoryId: GROCERIES,
        categoryName: 'Groceries',
        privacyLevel: 'total_only',
        totalAmountMinor: '19200',
        currency: 'PLN',
        // Anna's own two; Bob's transaction stays hidden at the default total_only level.
        transactionCount: 2,
        unconverted: [],
        transactions: expect.arrayContaining([
          expect.objectContaining({
            description: 'Market',
            amountMinor: '-20000',
            currency: 'PLN',
            unconverted: false,
          }),
          expect.objectContaining({
            description: 'Market refund',
            amountMinor: '5000',
            currency: 'PLN',
            unconverted: false,
          }),
        ]),
      });
      expect(groceries?.transactions).toHaveLength(2);
    });

    it("gives the partner his own count and Anna's total, never her transactions", async () => {
      const res = await get<{ categories: CategoryBody[] }>(
        bob,
        `/households/${bob.householdId}/dashboard?planId=${planId}`,
      );

      expect(res.status).toBe(200);
      expect(res.raw).not.toContain('Market');
      const groceries = res.body.categories.find((c) => c.categoryId === GROCERIES);
      expect(groceries).toMatchObject({ totalAmountMinor: '19200', transactionCount: 1 });
    });

    it('flags an own transaction without a rate as unconverted in its own currency, a converted one not', async () => {
      const early = await insertTx(anna, annaAccount, '2026-09-05', -700n, 'EUR', 'Early coffee');
      await insertMapping(early, groceriesItem, anna);

      const res = await get<{ categories: CategoryBody[] }>(
        anna,
        `/households/${anna.householdId}/dashboard?planId=${planId}`,
      );

      expect(res.status).toBe(200);
      const groceries = res.body.categories.find((c) => c.categoryId === GROCERIES);
      expect(groceries?.transactions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            description: 'Early coffee',
            amountMinor: '-700',
            currency: 'EUR',
            unconverted: true,
          }),
          expect.objectContaining({ description: 'Market', currency: 'PLN', unconverted: false }),
        ]),
      );
    });

    it('answers 200 and lists the amount with no rate apart from the category total', async () => {
      const early = await insertTx(bob, bobAccount, '2026-09-05', -500n, 'EUR', 'Early groceries');
      await insertMapping(early, groceriesItem, bob);

      const res = await get<{ categories: CategoryBody[] }>(
        anna,
        `/households/${anna.householdId}/dashboard?planId=${planId}`,
      );

      expect(res.status).toBe(200);
      const groceries = res.body.categories.find((c) => c.categoryId === GROCERIES);
      expect(groceries).toMatchObject({
        totalAmountMinor: '19200',
        currency: 'PLN',
        unconverted: [{ amountMinor: '500', currency: 'EUR' }],
      });
    });
  });

  describe('PUT /categories/:id/privacy/:userId (PRIV-001)', () => {
    async function setLevel(
      caller: Member,
      owner: Member,
      level: string,
      categoryId: string = GROCERIES,
    ): Promise<{ status: number; body: { code?: string; privacy?: string } }> {
      const res = await app.inject({
        method: 'PUT',
        url: `/categories/${categoryId}/privacy/${owner.userId}`,
        headers: caller.auth,
        payload: { level },
      });

      return { status: res.statusCode, body: res.json() };
    }

    async function groceriesFor(member: Member): Promise<CategoryBody & { raw: string }> {
      const res = await get<{ categories: CategoryBody[] }>(
        member,
        `/households/${member.householdId}/dashboard?planId=${planId}`,
      );
      expect(res.status).toBe(200);
      const groceries = res.body.categories.find((c) => c.categoryId === GROCERIES);
      if (groceries === undefined) {
        throw new Error('Groceries is missing from the household dashboard');
      }

      return { ...groceries, raw: res.raw };
    }

    function descriptions(category: CategoryBody): string[] {
      return category.transactions.map((t) => t.description).sort();
    }

    async function storedLevels(): Promise<{ owner_user_id: string; level: string }[]> {
      const { rows } = await getPool().query<{ owner_user_id: string; level: string }>(
        'SELECT owner_user_id, level FROM category_privacy WHERE household_id = $1 ORDER BY level',
        [anna.householdId],
      );

      return rows;
    }

    it("refuses a partner's attempt to widen the other member's level and changes nothing", async () => {
      const attempt = await setLevel(anna, bob, 'full_detail');

      expect(attempt.status).toBe(403);
      expect(attempt.body.code).toBe('category_privacy_not_owner');
      expect(await storedLevels()).toEqual([]);
      const seen = await groceriesFor(anna);
      expect(seen.privacyLevel).toBe('total_only');
      expect(seen.transactionCount).toBe(2);
      expect(seen.raw).not.toContain('Bob secret');
    });

    it("a member's own level never widens what they see of the partner (deep review M1)", async () => {
      const own = await setLevel(anna, anna, 'full_detail');

      expect(own.status).toBe(200);
      expect(own.body.privacy).toBe('full_detail');
      expect(await storedLevels()).toEqual([{ owner_user_id: anna.userId, level: 'full_detail' }]);
      // Anna still sees Bob at his own (default) level ...
      const annaView = await groceriesFor(anna);
      expect(annaView.privacyLevel).toBe('total_only');
      expect(annaView.transactionCount).toBe(2);
      expect(annaView.raw).not.toContain('Bob secret');
      // ... while Bob now sees Anna's two transactions counted, at the level she chose.
      const bobView = await groceriesFor(bob);
      expect(bobView.privacyLevel).toBe('full_detail');
      expect(bobView.transactionCount).toBe(3);
    });

    it('shows the partner per level the owner set: counts, then back to the total only', async () => {
      expect((await setLevel(bob, bob, 'total_with_counts')).status).toBe(200);
      const counted = await groceriesFor(anna);
      expect(counted.privacyLevel).toBe('total_with_counts');
      expect(counted.transactionCount).toBe(3);
      expect(counted.totalAmountMinor).toBe('19200');
      expect(counted.raw).not.toContain('Bob secret');
      expect(descriptions(counted)).toEqual(['Market', 'Market refund']);

      expect((await setLevel(bob, bob, 'full_detail')).status).toBe(200);
      const full = await groceriesFor(anna);
      expect(full.privacyLevel).toBe('full_detail');
      expect(full.transactionCount).toBe(3);
      expect(descriptions(full)).toEqual(['Bob secret', 'Market', 'Market refund']);
      const bobs = full.transactions.find((t) => t.description === 'Bob secret');
      expect(bobs).toEqual({
        transactionId: bobGroceriesTx,
        merchantName: null,
        description: 'Bob secret',
        amountMinor: '-4200',
        currency: 'PLN',
        unconverted: false,
        bookedAt: '2026-09-10',
      });
      expect(full.raw).not.toContain(bobAccount);

      expect((await setLevel(bob, bob, 'total_only')).status).toBe(200);
      const hidden = await groceriesFor(anna);
      expect(hidden.privacyLevel).toBe('total_only');
      expect(hidden.transactionCount).toBe(2);
      expect(hidden.totalAmountMinor).toBe('19200');
      expect(descriptions(hidden)).toEqual(['Market', 'Market refund']);
      expect(hidden.raw).not.toContain('Bob secret');
      expect(await storedLevels()).toEqual([{ owner_user_id: bob.userId, level: 'total_only' }]);
    });

    it('lists each member their own level only', async () => {
      await setLevel(bob, bob, 'total_with_counts');

      const annaList = await get<{ id: string; privacy: string }[]>(anna, '/categories');
      const bobList = await get<{ id: string; privacy: string }[]>(bob, '/categories');

      expect(annaList.body.find((c) => c.id === GROCERIES)?.privacy).toBe('total_only');
      expect(bobList.body.find((c) => c.id === GROCERIES)?.privacy).toBe('total_with_counts');
    });

    it('no longer takes a level through PATCH /categories/:id', async () => {
      const hobby = await createCategory(anna, 'Hobby');

      const patched = await app.inject({
        method: 'PATCH',
        url: `/categories/${hobby}`,
        headers: bob.auth,
        payload: { privacy: 'full_detail' },
      });

      expect(patched.statusCode).toBe(400);
      expect(await storedLevels()).toEqual([]);
    });

    it('takes `me` as the caller and rejects a malformed member id', async () => {
      const mine = await app.inject({
        method: 'PUT',
        url: `/categories/${GROCERIES}/privacy/me`,
        headers: bob.auth,
        payload: { level: 'total_with_counts' },
      });
      const malformed = await app.inject({
        method: 'PUT',
        url: `/categories/${GROCERIES}/privacy/not-a-uuid`,
        headers: bob.auth,
        payload: { level: 'full_detail' },
      });

      expect(mine.statusCode).toBe(200);
      expect(malformed.statusCode).toBe(400);
      expect(await storedLevels()).toEqual([
        { owner_user_id: bob.userId, level: 'total_with_counts' },
      ]);
    });

    it("hides another household's category and rejects an unknown level", async () => {
      const eve = await register('eve-d@example.com');
      const hobby = await createCategory(anna, 'Hobby');

      const foreign = await setLevel(eve, eve, 'full_detail', hobby);
      const unknown = await setLevel(anna, anna, 'everything');

      expect(foreign.status).toBe(404);
      expect(foreign.body.code).toBe('category_not_found');
      expect(unknown.status).toBe(400);
      expect(await storedLevels()).toEqual([]);
    });
  });

  describe('GET /plans/:id/dashboard/unplanned', () => {
    it("lists only the caller's own transactions", async () => {
      const annaList = await get<UnplannedBody>(
        anna,
        `/plans/${planId}/dashboard/unplanned?direction=expense&limit=1000`,
      );
      const bobList = await get<UnplannedBody>(
        bob,
        `/plans/${planId}/dashboard/unplanned?direction=expense`,
      );

      expect(annaList.status).toBe(200);
      expect(annaList.raw).not.toContain('Bob private taxi');
      expect(annaList.body.items).toEqual([]);
      expect(bobList.body.items.map((i) => i.description)).toEqual(['Bob private taxi']);
    });

    it('marks only the rows with no rate published on or before their booking date', async () => {
      await insertTx(bob, bobAccount, '2026-09-25', -700n, 'EUR', 'Late taxi'); // 11 Sep rate, 14 days old
      await insertTx(bob, bobAccount, '2026-09-05', -700n, 'EUR', 'Early taxi'); // before any rate

      const list = await get<UnplannedBody>(
        bob,
        `/plans/${planId}/dashboard/unplanned?direction=expense`,
      );

      expect(list.status).toBe(200);
      const marks = new Map(list.body.items.map((i) => [i.description, i.unconverted]));
      expect(Object.fromEntries(marks)).toEqual({
        'Late taxi': false,
        'Bob private taxi': false,
        'Early taxi': true,
      });
    });
  });

  /**
   * ACC-001: Bob marks his EUR account personal. Before the mark the shared plan counts his
   * mapped groceries (42.00 PLN of the 192.00) and his unplanned taxi (86.00 PLN).
   */
  describe('personal accounts (ACC-001)', () => {
    interface AccountBody {
      readonly id: string;
      readonly isPersonal: boolean;
    }

    async function setPersonal(
      member: Member,
      account: string,
      isPersonal: unknown,
    ): Promise<{ status: number; body: AccountBody }> {
      const res = await app.inject({
        method: 'PATCH',
        url: `/accounts/${account}`,
        headers: member.auth,
        payload: { isPersonal },
      });

      return { status: res.statusCode, body: res.json<AccountBody>() };
    }

    async function bobAccountId(): Promise<string> {
      const res = await get<AccountBody[]>(bob, '/accounts');
      expect(res.body.map((a) => a.isPersonal)).toEqual([false]);

      return res.body[0]!.id;
    }

    async function storedFlag(account: string): Promise<boolean> {
      const { rows } = await getPool().query<{ is_personal: boolean }>(
        'SELECT is_personal FROM bank_accounts WHERE id = $1',
        [account],
      );

      return rows[0]!.is_personal;
    }

    it('AC1: the owner marks and unmarks the account; GET /accounts shows the flag', async () => {
      const account = await bobAccountId();

      const marked = await setPersonal(bob, account, true);
      expect(marked.status).toBe(200);
      expect(marked.body).toMatchObject({ id: account, isPersonal: true });
      expect((await get<AccountBody[]>(bob, '/accounts')).body[0]!.isPersonal).toBe(true);

      const unmarked = await setPersonal(bob, account, false);
      expect(unmarked.body.isPersonal).toBe(false);
      expect(await storedFlag(account)).toBe(false);
    });

    it('AC1: the partner cannot change it (404, nothing written); a non-boolean is rejected', async () => {
      const account = await bobAccountId();

      expect((await setPersonal(anna, account, true)).status).toBe(404);
      expect(await storedFlag(account)).toBe(false);
      expect((await setPersonal(bob, account, 'yes')).status).toBe(400);
      expect(await storedFlag(account)).toBe(false);
    });

    it('AC2/AC3: the shared plan dashboard leaves the personal account out, for the partner and the owner', async () => {
      const before = await get<DashboardBody>(anna, `/plans/${planId}/dashboard`);
      expect(before.body.totalActualExpenses).toEqual({ amountMinor: '19200', currency: 'PLN' });
      expect(before.body.unplannedExpenses).toEqual({ amountMinor: '8600', currency: 'PLN' });

      await setPersonal(bob, await bobAccountId(), true);

      for (const viewer of [anna, bob]) {
        const res = await get<DashboardBody>(viewer, `/plans/${planId}/dashboard`);
        expect(res.status).toBe(200);
        expect(res.body.totalActualExpenses).toEqual({ amountMinor: '15000', currency: 'PLN' });
        expect(res.body.unplannedExpenses).toEqual({ amountMinor: '0', currency: 'PLN' });
        expect(
          res.body.expenseLines.find((l) => l.plannedItemId === groceriesItem)?.actual,
        ).toEqual({ amountMinor: '15000', currency: 'PLN' });
      }
    });

    it('AC3: the household dashboard shows the partner no amount or count of the personal account', async () => {
      await setPersonal(bob, await bobAccountId(), true);

      const annaView = await get<{ categories: CategoryBody[] }>(
        anna,
        `/households/${anna.householdId}/dashboard?planId=${planId}`,
      );
      const bobView = await get<{ categories: CategoryBody[] }>(
        bob,
        `/households/${bob.householdId}/dashboard?planId=${planId}`,
      );

      expect(annaView.raw).not.toContain('Bob secret');
      expect(annaView.body.categories.find((c) => c.categoryId === GROCERIES)).toMatchObject({
        totalAmountMinor: '15000',
        transactionCount: 2,
      });
      // Shared totals are the same for the owner: his personal row is not in them either.
      expect(bobView.body.categories.find((c) => c.categoryId === GROCERIES)).toMatchObject({
        totalAmountMinor: '15000',
        transactionCount: 0,
      });
    });

    it('AC2: the owner still sees the personal account in his own views', async () => {
      const personal = await createPlan(bob, 'personal', 'PLN');
      await setPersonal(bob, await bobAccountId(), true);

      const own = await get<DashboardBody>(bob, `/plans/${personal}/dashboard`);
      const ownList = await get<{ items: { description: string }[] }>(
        bob,
        `/plans/${personal}/dashboard/unplanned?direction=expense`,
      );
      const sharedList = await get<{ items: { description: string }[] }>(
        bob,
        `/plans/${planId}/dashboard/unplanned?direction=expense`,
      );
      const transactions = await get<{ items: { description: string }[] }>(bob, '/transactions');

      // The taxi (20.00 EUR = 86.00 PLN) still counts in his personal plan.
      expect(own.body.unplannedExpenses).toEqual({ amountMinor: '8600', currency: 'PLN' });
      expect(ownList.body.items.map((i) => i.description)).toEqual(['Bob private taxi']);
      expect(sharedList.body.items).toEqual([]);
      expect(transactions.body.items.map((i) => i.description).sort()).toEqual([
        'Bob private taxi',
        'Bob secret',
      ]);
    });

    it('AC2: the weekly digest numbers drop the personal account (positive control: they include it before)', async () => {
      // Admin connection: the cron worker runs outside a request, so no tenant scope applies.
      const db = getDb();
      const reader = new PlanActualsWeeklyDigestSummaryReader(
        new DrizzlePlanRepository(db),
        new PlanActualsService(
          new DrizzlePlannedItemRepository(db),
          new DrizzlePlanActivityReader(db),
          new PlanFxRatesLoader(new DrizzleFxRateRepository(db)),
        ),
      );
      const digestFor = async (member: Member) =>
        reader.startRun(new Date('2026-09-30T06:00:00Z')).read({
          householdId: HouseholdId.of(member.householdId),
          userId: UserId.of(member.userId),
        });

      // Control: Anna 150.00 PLN + Bob's 10.00 EUR groceries (42.00 PLN) = 192.00 PLN.
      expect((await digestFor(anna))?.totalSpent).toEqual({ amountMinor: 19200n, currency: 'PLN' });

      await setPersonal(bob, await bobAccountId(), true);

      for (const member of [anna, bob]) {
        expect((await digestFor(member))?.totalSpent).toEqual({
          amountMinor: 15000n,
          currency: 'PLN',
        });
      }
    });

    it('AC4: the flag is retroactive both ways: unmarking restores the totals, a past period follows too', async () => {
      const account = await bobAccountId();
      const august = await app.inject({
        method: 'POST',
        url: '/plans',
        headers: anna.auth,
        payload: {
          name: 'August',
          type: 'household',
          periodKind: 'monthly',
          periodStart: '2026-08-01',
          baseCurrency: 'PLN',
        },
      });
      const augustPlan = august.json<{ id: string }>().id;
      await getPool().query(
        `INSERT INTO fx_rates (id, base, quote, rate_on_date, rate, source)
         VALUES ($1, 'EUR', 'PLN', '2026-08-10', '4.00', 'ecb')`,
        [uuidv7()],
      );
      await insertTx(bob, account, '2026-08-10', -500n, 'EUR', 'Bob August');
      async function unplannedOf(plan: string): Promise<string> {
        const res = await get<DashboardBody>(anna, `/plans/${plan}/dashboard`);

        return res.body.unplannedExpenses.amountMinor;
      }
      expect(await unplannedOf(augustPlan)).toBe('2000');

      await setPersonal(bob, account, true);
      expect(await unplannedOf(augustPlan)).toBe('0');
      expect(await unplannedOf(planId)).toBe('0');

      await setPersonal(bob, account, false);
      expect(await unplannedOf(augustPlan)).toBe('2000');
      expect(await unplannedOf(planId)).toBe('8600');
    });
  });

  async function get<T>(
    member: Member,
    url: string,
  ): Promise<{ status: number; body: T; raw: string }> {
    const res = await app.inject({ method: 'GET', url, headers: member.auth });

    return { status: res.statusCode, body: res.json<T>(), raw: res.body };
  }

  async function register(email: string): Promise<Member> {
    const res = await registerVerified(app, { email, password: PASSWORD });
    expect(res.statusCode).toBe(201);
    const { userId, accessToken } = res.json<{ userId: string; accessToken: string }>();

    return {
      userId,
      householdId: await householdOf(userId),
      auth: { authorization: `Bearer ${accessToken}` },
    };
  }

  /**
   * The CLN-006 journey: the owner invites `address`, the worker delivers the email,
   * the partner registers and accepts the token from the link (a 2-member household).
   */
  async function partnerOf(owner: Member, address: string): Promise<Member> {
    const invited = await app.inject({
      method: 'POST',
      url: '/households/invites',
      headers: owner.auth,
      payload: { email: address },
    });
    expect(invited.statusCode).toBe(201);
    const token = INVITE_LINK.exec(await deliverInviteEmail(address))?.[1];
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const partner = await register(address);
    const accepted = await app.inject({
      method: 'POST',
      url: '/households/invites/accept',
      headers: partner.auth,
      payload: { token },
    });
    expect(accepted.statusCode).toBe(200);
    const joined = accepted.json<{ householdId: string; accessToken: string }>();
    expect(joined.householdId).toBe(owner.householdId);
    const members = await getPool().query(
      'SELECT user_id FROM household_users WHERE household_id = $1',
      [owner.householdId],
    );
    expect(members.rowCount).toBe(2);

    return {
      userId: partner.userId,
      householdId: joined.householdId,
      auth: { authorization: `Bearer ${joined.accessToken}` },
    };
  }

  /** What the worker does: dispatch the pending outbox rows; returns the html sent to `address`. */
  async function deliverInviteEmail(address: string): Promise<string> {
    const channel = new InMemoryEmailChannel();
    const dispatcher = new DispatchNotificationProcessor(
      new DrizzleNotificationRepository(getDb(), getHouseholdLock()),
      channel,
      new MjmlTemplateRenderer(TEMPLATE_DIR),
    );
    const pending = await getPool().query<{ id: string }>(
      'SELECT id FROM notifications_outbox WHERE sent_at IS NULL AND failed_at IS NULL ORDER BY created_at',
    );
    for (const row of pending.rows) {
      await dispatcher.process(
        createMock<Job<DispatchNotificationJobPayload>>({ data: { outboxId: row.id } }),
      );
    }

    return channel.sent.find((mail) => mail.to === address)?.html ?? '';
  }

  async function householdOf(userId: string): Promise<string> {
    const rows = await getPool().query<{ household_id: string }>(
      'SELECT household_id FROM household_users WHERE user_id = $1',
      [userId],
    );

    return rows.rows[0]?.household_id ?? '';
  }

  async function createPlan(
    member: Member,
    type: 'household' | 'personal',
    baseCurrency: string,
  ): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/plans',
      headers: member.auth,
      payload: {
        name: `${type} ${baseCurrency}`,
        type,
        periodKind: 'monthly',
        periodStart: PERIOD_START,
        baseCurrency,
      },
    });
    expect(res.statusCode).toBe(201);

    return res.json<{ id: string }>().id;
  }

  async function createCategory(member: Member, name: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/categories',
      headers: member.auth,
      payload: { name, kind: 'expense' },
    });
    expect(res.statusCode).toBe(201);

    return res.json<{ id: string }>().id;
  }

  async function addItem(
    member: Member,
    plan: string,
    categoryId: string,
    amountMinor: string,
    currency: string,
  ): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: `/plans/${plan}/items`,
      headers: member.auth,
      payload: { categoryId, direction: 'expense', amountMinor, currency },
    });
    expect(res.statusCode).toBe(201);

    return res.json<{ id: string }>().id;
  }

  async function insertAccount(member: Member, currency: string): Promise<string> {
    const connection = uuidv7();
    const account = uuidv7();
    await getPool().query(
      `INSERT INTO bank_connections (id, household_id, user_id, provider, bank_id)
       VALUES ($1, $2, $3, 'manual', 'manual')`,
      [connection, member.householdId, member.userId],
    );
    await getPool().query(
      `INSERT INTO bank_accounts (id, household_id, owner_user_id, connection_id, external_id, name, currency)
       VALUES ($1, $2, $3, $4, $5, 'Main', $6)`,
      [account, member.householdId, member.userId, connection, account, currency],
    );

    return account;
  }

  async function insertTx(
    member: Member,
    account: string,
    occurredOn: string,
    amountMinor: bigint,
    currency: string,
    description: string,
    ignored = false,
  ): Promise<string> {
    const id = uuidv7();
    await getPool().query(
      `INSERT INTO transactions (id, household_id, account_id, occurred_on, amount_minor, currency, description, ignored)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        member.householdId,
        account,
        occurredOn,
        amountMinor.toString(),
        currency,
        description,
        ignored,
      ],
    );

    return id;
  }

  async function insertMapping(transaction: string, item: string, by: Member): Promise<void> {
    await getPool().query(
      `INSERT INTO transaction_mappings (transaction_id, household_id, planned_item_id, amount_minor, currency, mapped_by)
       SELECT id, household_id, $2, amount_minor, currency, $3 FROM transactions WHERE id = $1`,
      [transaction, item, by.userId],
    );
  }
});
