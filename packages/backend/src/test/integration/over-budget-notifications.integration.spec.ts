import 'reflect-metadata';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { Job } from 'bullmq';
import {
  BankAccountId,
  CategoryId,
  HouseholdId,
  IsoDate,
  Money,
  PlannedItemId,
  PlanId,
  TransactionId,
  UserId,
} from '@power-budget/core';
import * as schema from '../../../drizzle/schema.js';
import { runInDbScope } from '../../infrastructure/database/DbScope.js';
import { ScopedPool } from '../../infrastructure/database/ScopedPool.js';
import { DrizzleTransactionRepository } from '../../infrastructure/transactions/DrizzleTransactionRepository.js';
import { DrizzleMappingRepository } from '../../infrastructure/transactions/DrizzleMappingRepository.js';
import { DrizzleTransferRepository } from '../../infrastructure/transactions/DrizzleTransferRepository.js';
import { DrizzleMerchantRuleRepository } from '../../infrastructure/categorisation/DrizzleMerchantRuleRepository.js';
import { DrizzlePlannedItemResolver } from '../../infrastructure/categorisation/DrizzlePlannedItemResolver.js';
import { DrizzlePlannedHintReader } from '../../infrastructure/categorisation/DrizzlePlannedHintReader.js';
import { DrizzlePlanRepository } from '../../infrastructure/plans/DrizzlePlanRepository.js';
import { DrizzlePlannedItemRepository } from '../../infrastructure/plans/DrizzlePlannedItemRepository.js';
import { DrizzlePlanActivityReader } from '../../infrastructure/plans/DrizzlePlanActivityReader.js';
import { DrizzleCategoryRepository } from '../../infrastructure/categories/DrizzleCategoryRepository.js';
import { DrizzleFxRateRepository } from '../../infrastructure/fx/DrizzleFxRateRepository.js';
import { DrizzleOverBudgetThresholdRepository } from '../../infrastructure/notifications/DrizzleOverBudgetThresholdRepository.js';
import { DrizzleOverBudgetEpisodeRepository } from '../../infrastructure/notifications/DrizzleOverBudgetEpisodeRepository.js';
import { RetryPendingOverBudgetEvaluationsUseCase } from '../../application/notifications/use-cases/RetryPendingOverBudgetEvaluationsUseCase.js';
import { DrizzleHouseholdRepository } from '../../infrastructure/auth/DrizzleHouseholdRepository.js';
import { HouseholdAccess } from '../../application/auth/services/HouseholdAccess.js';
import {
  GetHouseholdNotificationSettingsUseCase,
  UpdateHouseholdNotificationSettingsUseCase,
} from '../../application/auth/use-cases/HouseholdNotificationSettingsUseCases.js';
import { DrizzleNotificationRepository } from '../../infrastructure/notifications/DrizzleNotificationRepository.js';
import { DrizzleNotificationOutbox } from '../../infrastructure/notifications/DrizzleNotificationOutbox.js';
import { MjmlTemplateRenderer } from '../../infrastructure/notifications/MjmlTemplateRenderer.js';
import { DispatchNotificationProcessor } from '../../infrastructure/notifications/workers/DispatchNotificationProcessor.js';
import type { DispatchNotificationJobPayload } from '../../infrastructure/notifications/BullMQNotificationDispatchQueue.js';
import { LearnMerchantRuleUseCase } from '../../application/categorisation/LearnMerchantRuleUseCase.js';
import { SuggestFromPlannedHintsUseCase } from '../../application/categorisation/SuggestFromPlannedHintsUseCase.js';
import { SuggestFromMerchantRulesUseCase } from '../../application/categorisation/SuggestFromMerchantRulesUseCase.js';
import { EnqueueNotificationUseCase } from '../../application/notifications/use-cases/EnqueueNotificationUseCase.js';
import { OverBudgetDetectorUseCase } from '../../application/notifications/use-cases/OverBudgetDetectorUseCase.js';
import { EvaluateOverBudgetUseCase } from '../../application/notifications/use-cases/EvaluateOverBudgetUseCase.js';
import { IngestBankTransactionsUseCase } from '../../application/transactions/use-cases/IngestBankTransactionsUseCase.js';
import { MapTransactionUseCase } from '../../application/transactions/use-cases/MapTransactionUseCase.js';
import { BulkMapTransactionsUseCase } from '../../application/transactions/use-cases/BulkMapTransactionsUseCase.js';
import { UpdatePlannedItemUseCase } from '../../application/plans/use-cases/UpdatePlannedItemUseCase.js';
import { PlanActualsService } from '../../application/plans/PlanActualsService.js';
import { PlanFxRatesLoader } from '../../application/plans/plan-fx-rates.js';
import { noopOverBudgetEvaluator } from '../doubles/NoopOverBudgetEvaluator.js';
import type { AuditLogPort, PlanActualsReader } from '../../domain/plans/ports.js';
import type {
  NotificationOutbox,
  OverBudgetEpisodeRepository,
} from '../../domain/notifications/ports.js';
import type { RawTransaction } from '../../domain/bank/entities.js';
import { InMemoryEmailChannel } from '../doubles/InMemoryEmailChannel.js';
import { getDb, getPool, resetState, startContainers, stopContainers } from './setup.js';

/**
 * REQ-003: the 80 % and 100 % over-budget emails (PRODUCT §4.10, story 12) through the real
 * path: map / bulk-map / ingest / planned-amount edit -> outbox row -> dispatch -> email.
 * Real Postgres, app role with RLS for the plan side, superuser for the outbox.
 */
const TEMPLATE_DIR = join(__dirname, '../../infrastructure/notifications/templates');
const NOW = new Date('2026-11-15T10:00:00Z');

interface Fixture {
  readonly householdId: HouseholdId;
  readonly ann: UserId;
  readonly bob: UserId;
  readonly accountId: BankAccountId;
  readonly groceries: CategoryId;
  readonly novPersonal: PlanId;
  readonly novPersonalGroceries: PlannedItemId;
  readonly novHousehold: PlanId;
  readonly novHouseholdRent: PlannedItemId;
  readonly octPersonal: PlanId;
  readonly octPersonalGroceries: PlannedItemId;
  readonly decPersonal: PlanId;
  readonly decPersonalGroceries: PlannedItemId;
}

let fixtures: Pool;
let appPool: Pool;
let F: Fixture;
let email: InMemoryEmailChannel;
let processor: DispatchNotificationProcessor;
let notificationRepo: DrizzleNotificationRepository;
let ingest: IngestBankTransactionsUseCase;
let mapUseCase: MapTransactionUseCase;
let bulkMap: BulkMapTransactionsUseCase;
let updateItem: UpdatePlannedItemUseCase;
let controlMap: MapTransactionUseCase;

function asHousehold<T>(fn: () => Promise<T>): Promise<T> {
  return runInDbScope({ kind: 'household', householdId: F.householdId, userId: F.ann }, fn);
}

function asWorker<T>(fn: () => Promise<T>): Promise<T> {
  return runInDbScope({ kind: 'system', reason: 'worker' }, fn);
}

async function seed(): Promise<Fixture> {
  const f: Fixture = {
    householdId: HouseholdId.of(uuidv7()),
    ann: UserId.of(uuidv7()),
    bob: UserId.of(uuidv7()),
    accountId: BankAccountId.of(uuidv7()),
    groceries: CategoryId.of(uuidv7()),
    novPersonal: PlanId.of(uuidv7()),
    novPersonalGroceries: PlannedItemId.of(uuidv7()),
    novHousehold: PlanId.of(uuidv7()),
    novHouseholdRent: PlannedItemId.of(uuidv7()),
    octPersonal: PlanId.of(uuidv7()),
    octPersonalGroceries: PlannedItemId.of(uuidv7()),
    decPersonal: PlanId.of(uuidv7()),
    decPersonalGroceries: PlannedItemId.of(uuidv7()),
  };
  const q = fixtures;
  const connectionId = uuidv7();
  await q.query(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, 'Ann')`, [
    f.ann,
    `ann-${f.ann}@example.com`,
  ]);
  await q.query(
    `INSERT INTO users (id, email, display_name, locale_preference) VALUES ($1, $2, 'Bob', 'pl')`,
    [f.bob, `bob-${f.bob}@example.com`],
  );
  await q.query(`INSERT INTO households (id, name, base_currency) VALUES ($1, 'h', 'PLN')`, [
    f.householdId,
  ]);
  for (const [userId, role] of [
    [f.ann, 'owner'],
    [f.bob, 'member'],
  ]) {
    await q.query(`INSERT INTO household_users (household_id, user_id, role) VALUES ($1, $2, $3)`, [
      f.householdId,
      userId,
      role,
    ]);
  }
  await q.query(
    `INSERT INTO bank_connections (id, household_id, user_id, provider, bank_id)
     VALUES ($1, $2, $3, 'enable_banking', 'PKO')`,
    [connectionId, f.householdId, f.ann],
  );
  await q.query(
    `INSERT INTO bank_accounts (id, household_id, owner_user_id, connection_id, external_id, name, currency)
     VALUES ($1, $2, $3, $4, 'ext-1', 'Main', 'PLN')`,
    [f.accountId, f.householdId, f.ann, connectionId],
  );
  await q.query(`INSERT INTO categories (id, household_id, name) VALUES ($1, $2, 'Groceries')`, [
    f.groceries,
    f.householdId,
  ]);
  const plans: readonly [PlanId, string, string, string, string, PlannedItemId][] = [
    [f.novPersonal, 'personal', 'Nov personal', '2026-11-01', '2026-11-30', f.novPersonalGroceries],
    [f.novHousehold, 'household', 'Nov household', '2026-11-01', '2026-11-30', f.novHouseholdRent],
    [f.octPersonal, 'personal', 'Oct personal', '2026-10-01', '2026-10-31', f.octPersonalGroceries],
    [f.decPersonal, 'personal', 'Dec personal', '2026-12-01', '2026-12-31', f.decPersonalGroceries],
  ];
  for (const [planId, type, name, start, end, itemId] of plans) {
    await q.query(
      `INSERT INTO plans (id, household_id, owner_user_id, name, type, period_kind, period_start, period_end, base_currency)
       VALUES ($1, $2, $3, $4, $5, 'monthly', $6, $7, 'PLN')`,
      [planId, f.householdId, type === 'personal' ? f.ann : null, name, type, start, end],
    );
    await q.query(
      `INSERT INTO planned_items (id, plan_id, household_id, category_id, direction, amount_minor, currency)
       VALUES ($1, $2, $3, $4, 'expense', 100000, 'PLN')`,
      [itemId, planId, f.householdId, f.groceries],
    );
  }

  return f;
}

function raw(date: string, reference: string, zloty: number, merchant = 'Shop'): RawTransaction {
  return {
    accountExternalId: 'ext-1',
    status: 'booked',
    entryReference: reference,
    bookingDate: IsoDate.of(date),
    valueDate: null,
    transactionDate: null,
    amountMinor: BigInt(-zloty * 100),
    currency: 'PLN',
    direction: 'debit',
    originalAmount: null,
    counterpartyName: merchant,
    counterpartyIban: null,
    remittance: `Card payment ${merchant}`,
    mcc: null,
    bankTxCode: null,
    balanceAfter: null,
  };
}

async function ingestRow(date: string, reference: string, zloty: number): Promise<TransactionId> {
  await asHousehold(() =>
    ingest.execute({
      accountId: F.accountId,
      rawTransactions: [raw(date, reference, zloty)],
      householdId: F.householdId,
      ownerUserId: F.ann,
    }),
  );
  const { rows } = await fixtures.query<{ id: string }>(
    `SELECT id FROM transactions WHERE external_id = $1 AND household_id = $2`,
    [reference, F.householdId],
  );

  return TransactionId.of(rows[0]!.id);
}

function mapTo(
  id: TransactionId,
  plannedItemId: PlannedItemId | null,
  useCase: MapTransactionUseCase = mapUseCase,
): Promise<void> {
  return asHousehold(() =>
    useCase.execute({
      transactionId: id,
      plannedItemId,
      by: F.ann,
      householdId: F.householdId,
    }),
  );
}

/** Dispatches every pending outbox row the way the worker does, then returns the emails delivered so far. */
async function dispatchPending(): Promise<typeof email.sent> {
  const { rows } = await fixtures.query<{ id: string }>(
    `SELECT id FROM notifications_outbox WHERE sent_at IS NULL AND failed_at IS NULL ORDER BY created_at`,
  );
  for (const row of rows) {
    const job = createMock<Job<DispatchNotificationJobPayload>>({ data: { outboxId: row.id } });
    await processor.process(job);
  }

  return email.sent;
}

async function outboxKinds(): Promise<string[]> {
  const { rows } = await fixtures.query<{ kind: string; recipient_user_id: string }>(
    `SELECT kind, recipient_user_id FROM notifications_outbox ORDER BY kind`,
  );

  return rows.map((row) => row.kind);
}

let thresholdRepo: DrizzleOverBudgetThresholdRepository;
let getSettings: GetHouseholdNotificationSettingsUseCase;
let saveSettings: UpdateHouseholdNotificationSettingsUseCase;
let saveWithFailingCheck: UpdateHouseholdNotificationSettingsUseCase;
let retryPending: RetryPendingOverBudgetEvaluationsUseCase;
let episodeRepo: DrizzleOverBudgetEpisodeRepository;
let evaluator: EvaluateOverBudgetUseCase;
/** Saves the planned amount like the API does, but the check right after the save does not run. */
let updateItemUnchecked: UpdatePlannedItemUseCase;
/** An evaluator whose read of the actuals can be interleaved with another write. */
let racingEvaluator: EvaluateOverBudgetUseCase;
let beforeActualsRead: () => Promise<void>;
let afterActualsRead: () => Promise<void>;
/** An evaluator whose reads of the amount episodes can be followed by another write. */
let lateRacingEvaluator: EvaluateOverBudgetUseCase;
let afterEpisodeRead: () => Promise<void>;
let outbox: NotificationOutbox;
/** The outbox on the application role, so row level security applies as in production. */
let appOutbox: NotificationOutbox;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setAmount(
  zloty: number,
  useCase: UpdatePlannedItemUseCase = updateItem,
  patch: { note?: string } = {},
): Promise<unknown> {
  return asHousehold(() =>
    useCase.execute({
      planId: F.novPersonal,
      itemId: F.novPersonalGroceries,
      patch: { amount: Money.of(BigInt(zloty * 100), 'PLN'), ...patch },
      userId: F.ann,
      householdId: F.householdId,
    }),
  );
}

async function episodeOfGroceries(): Promise<{ episode: number; pending: boolean }> {
  const { rows } = await fixtures.query<{ episode: number; pending: boolean }>(
    `SELECT over_budget_episode AS episode, over_budget_evaluation_pending AS pending
     FROM planned_items WHERE id = $1`,
    [F.novPersonalGroceries],
  );

  return rows[0]!;
}

async function dedupeKeys(): Promise<string[]> {
  const { rows } = await fixtures.query<{ dedupe_key: string }>(
    `SELECT dedupe_key FROM notifications_outbox ORDER BY id`,
  );

  return rows.map((row) => row.dedupe_key);
}

/** Every outbox row as `kind@planned amount`, oldest first. */
async function queued(): Promise<string[]> {
  const { rows } = await fixtures.query<{ kind: string; planned: string }>(
    `SELECT kind, payload->>'planned' AS planned FROM notifications_outbox ORDER BY id`,
  );

  return rows.map((row) => `${row.kind}@${row.planned}`);
}

describe('Integration: over-budget emails at 80 % and 100 % (REQ-003)', () => {
  beforeAll(async () => {
    const containers = await startContainers();
    fixtures = getPool();
    appPool = ScopedPool.create({ connectionString: containers.appDatabaseUrl, max: 1 }, null);
    const db = drizzle(appPool, { schema });
    const adminDb = getDb();
    const txRepo = new DrizzleTransactionRepository(db);
    const mappings = new DrizzleMappingRepository(db);
    const rules = new DrizzleMerchantRuleRepository(db);
    const items = new DrizzlePlannedItemResolver(db);
    const planItems = new DrizzlePlannedItemRepository(db);
    const planRepo = new DrizzlePlanRepository(db);
    notificationRepo = new DrizzleNotificationRepository(adminDb);
    thresholdRepo = new DrizzleOverBudgetThresholdRepository(adminDb);
    const access = new HouseholdAccess(new DrizzleHouseholdRepository(adminDb));
    getSettings = new GetHouseholdNotificationSettingsUseCase(thresholdRepo, access);
    outbox = new DrizzleNotificationOutbox(
      adminDb,
      { schedule: async () => undefined },
      { next: () => uuidv7() },
      { now: () => NOW },
    );
    appOutbox = new DrizzleNotificationOutbox(
      db,
      { schedule: async () => undefined },
      { next: () => uuidv7() },
      { now: () => NOW },
    );
    episodeRepo = new DrizzleOverBudgetEpisodeRepository(db);
    const racingEpisodes: OverBudgetEpisodeRepository = {
      listByPlan: async (planId, scope) => {
        const read = await episodeRepo.listByPlan(planId, scope);
        await afterEpisodeRead();

        return read;
      },
      markEvaluated: (itemId, episode, scope) => episodeRepo.markEvaluated(itemId, episode, scope),
      findPendingPlans: (limit, after) => episodeRepo.findPendingPlans(limit, after),
    };
    const actuals = new PlanActualsService(
      planItems,
      new DrizzlePlanActivityReader(db),
      new PlanFxRatesLoader(new DrizzleFxRateRepository(db)),
    );
    const racingActuals: PlanActualsReader = {
      read: async (plan, asOf) => {
        await beforeActualsRead();
        const view = await actuals.read(plan, asOf);
        await afterActualsRead();

        return view;
      },
    };
    const categoryRepo = new DrizzleCategoryRepository(db);
    const detector = new OverBudgetDetectorUseCase(new EnqueueNotificationUseCase(outbox));
    const failLoudly = (message: string): void => {
      throw new Error(message);
    };
    evaluator = new EvaluateOverBudgetUseCase(
      planRepo,
      planItems,
      actuals,
      categoryRepo,
      notificationRepo,
      thresholdRepo,
      episodeRepo,
      detector,
      { now: () => NOW },
      failLoudly,
    );
    racingEvaluator = new EvaluateOverBudgetUseCase(
      planRepo,
      planItems,
      racingActuals,
      categoryRepo,
      notificationRepo,
      thresholdRepo,
      episodeRepo,
      detector,
      { now: () => NOW },
      failLoudly,
    );
    lateRacingEvaluator = new EvaluateOverBudgetUseCase(
      planRepo,
      planItems,
      actuals,
      categoryRepo,
      notificationRepo,
      thresholdRepo,
      racingEpisodes,
      detector,
      { now: () => NOW },
      failLoudly,
    );
    saveSettings = new UpdateHouseholdNotificationSettingsUseCase(thresholdRepo, access, evaluator);
    saveWithFailingCheck = new UpdateHouseholdNotificationSettingsUseCase(thresholdRepo, access, {
      ...evaluator,
      evaluateHousehold: async () => false,
    });
    retryPending = new RetryPendingOverBudgetEvaluationsUseCase(
      thresholdRepo,
      evaluator,
      new DrizzleOverBudgetEpisodeRepository(adminDb),
    );
    const memory = new LearnMerchantRuleUseCase(
      rules,
      items,
      () => NOW,
      () => undefined,
    );
    ingest = new IngestBankTransactionsUseCase(
      txRepo,
      uuidv7,
      new SuggestFromMerchantRulesUseCase(rules, items),
      new SuggestFromPlannedHintsUseCase(new DrizzlePlannedHintReader(db)),
      evaluator,
    );
    const transfers = new DrizzleTransferRepository(db);
    mapUseCase = new MapTransactionUseCase(txRepo, mappings, transfers, memory, evaluator);
    controlMap = new MapTransactionUseCase(
      txRepo,
      mappings,
      transfers,
      memory,
      noopOverBudgetEvaluator,
    );
    bulkMap = new BulkMapTransactionsUseCase(txRepo, mappings, memory, evaluator);
    updateItem = new UpdatePlannedItemUseCase(
      planRepo,
      planItems,
      createMock<AuditLogPort>(),
      evaluator,
    );
    updateItemUnchecked = new UpdatePlannedItemUseCase(
      planRepo,
      planItems,
      createMock<AuditLogPort>(),
      noopOverBudgetEvaluator,
    );
  });

  beforeEach(async () => {
    await resetState();
    F = await seed();
    beforeActualsRead = async () => undefined;
    afterActualsRead = async () => undefined;
    afterEpisodeRead = async () => undefined;
    email = new InMemoryEmailChannel();
    processor = new DispatchNotificationProcessor(
      notificationRepo,
      email,
      new MjmlTemplateRenderer(TEMPLATE_DIR),
    );
  });

  afterAll(async () => {
    await appPool?.end();
    await stopContainers();
  });

  it('AC1: crossing 80 % of a planned item sends one warning email, below 80 % sends none', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 700), F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(0);

    await mapTo(await ingestRow('2026-11-04', 'a-2', 150), F.novPersonalGroceries);

    const sent = await dispatchPending();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe('Budget alert — Power Budget');
    expect(sent[0]?.to).toBe(`ann-${F.ann}@example.com`);
    expect(sent[0]?.html).toContain('Groceries');
    expect(sent[0]?.html).toContain('850.00');
    expect(await outboxKinds()).toEqual(['over_budget_warning']);
  });

  it('AC2: crossing 100 % sends one more email, and repeat changes above a threshold send nothing', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 850), F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(1);

    await mapTo(await ingestRow('2026-11-04', 'a-2', 200), F.novPersonalGroceries);
    const afterExceeded = await dispatchPending();
    expect(afterExceeded.map((mail) => mail.subject)).toEqual([
      'Budget alert — Power Budget',
      'Over Budget Alert — Power Budget',
    ]);

    await mapTo(await ingestRow('2026-11-05', 'a-3', 50), F.novPersonalGroceries);
    await mapTo(await ingestRow('2026-11-06', 'a-4', 10), F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(2);
    expect(await outboxKinds()).toEqual(['over_budget', 'over_budget_warning']);
  });

  it('AC2: going from below 80 % straight past 100 % sends both the 80 % and the 100 % email', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 1200), F.novPersonalGroceries);

    expect(await outboxKinds()).toEqual(['over_budget', 'over_budget_warning']);
    expect((await dispatchPending()).map((mail) => mail.subject).sort()).toEqual([
      'Budget alert — Power Budget',
      'Over Budget Alert — Power Budget',
    ]);
  });

  it('dropping below a threshold and crossing it again in the same period does not resend', async () => {
    const big = await ingestRow('2026-11-03', 'a-1', 900);
    await mapTo(big, F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(1);

    await mapTo(big, null);
    await mapTo(big, F.novPersonalGroceries);

    expect(await dispatchPending()).toHaveLength(1);
    expect(await outboxKinds()).toEqual(['over_budget_warning']);
  });

  it('a different period re-arms the alert', async () => {
    await mapTo(await ingestRow('2026-11-03', 'n-1', 900), F.novPersonalGroceries);
    await mapTo(await ingestRow('2026-12-03', 'd-1', 900), F.decPersonalGroceries);

    const sent = await dispatchPending();

    expect(sent).toHaveLength(2);
    expect(await outboxKinds()).toEqual(['over_budget_warning', 'over_budget_warning']);
  });

  it('a personal plan emails its owner only', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 900), F.novPersonalGroceries);

    const sent = await dispatchPending();

    expect(sent.map((mail) => mail.to)).toEqual([`ann-${F.ann}@example.com`]);
  });

  it('a household plan emails every member in their own language', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'h-1', 900), F.novHouseholdRent);

    const sent = await dispatchPending();

    expect(sent.map((mail) => mail.to).sort()).toEqual(
      [`ann-${F.ann}@example.com`, `bob-${F.bob}@example.com`].sort(),
    );
    const bobMail = sent.find((mail) => mail.to.startsWith('bob-'));
    const annMail = sent.find((mail) => mail.to.startsWith('ann-'));
    expect(bobMail?.subject).toBe('Alert budżetowy — Power Budget');
    expect(annMail?.subject).toBe('Budget alert — Power Budget');
    expect(bobMail?.html).toContain('Alert budżetowy: osiągnięto 80% planu');
    expect(annMail?.html).toContain('Budget alert: 80% of plan reached');
  });

  it('a user who cannot receive email (bouncing) gets none while the partner still does', async () => {
    await fixtures.query(`UPDATE users SET email_bouncing = true WHERE id = $1`, [F.bob]);

    await bulkMapAs(await ingestRow('2026-11-03', 'h-1', 900), F.novHouseholdRent);

    const sent = await dispatchPending();
    expect(sent.map((mail) => mail.to)).toEqual([`ann-${F.ann}@example.com`]);
  });

  it('editing the planned amount down so the spend crosses 80 % sends the email', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 500), F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(0);

    await asHousehold(() =>
      updateItem.execute({
        planId: F.novPersonal,
        itemId: F.novPersonalGroceries,
        patch: { amount: Money.of(60000n, 'PLN') },
        userId: F.ann,
        householdId: F.householdId,
      }),
    );

    expect(await outboxKinds()).toEqual(['over_budget_warning']);
  });

  it('a bank-sync import that auto-maps a row into an item sends the email', async () => {
    await fixtures.query(`UPDATE planned_items SET match_hint = $2::jsonb WHERE id = $1`, [
      F.novPersonalGroceries,
      JSON.stringify({ counterpartyPattern: 'shop', amountMinor: '90000', toleranceMinor: '0' }),
    ]);

    await ingestRow('2026-11-03', 'sync-1', 900);

    expect(await outboxKinds()).toEqual(['over_budget_warning']);
  });

  it('a late bank import dated in a previous period crosses that period limit and sends the email', async () => {
    await fixtures.query(`UPDATE planned_items SET match_hint = $2::jsonb WHERE id = $1`, [
      F.octPersonalGroceries,
      JSON.stringify({ counterpartyPattern: 'shop', amountMinor: '90000', toleranceMinor: '0' }),
    ]);

    await ingestRow('2026-10-20', 'late-1', 900);

    expect(await outboxKinds()).toEqual(['over_budget_warning']);
    const sent = await dispatchPending();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.html).toContain('Oct personal');
  });

  it('a failed send is retried from the outbox and delivered once', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 900), F.novPersonalGroceries);
    email.failNext(1);
    const { rows } = await fixtures.query<{ id: string }>(`SELECT id FROM notifications_outbox`);
    const job = createMock<Job<DispatchNotificationJobPayload>>({
      data: { outboxId: rows[0]!.id },
    });

    await expect(processor.process(job)).rejects.toThrow('Email provider unavailable');
    expect(email.sent).toHaveLength(0);
    await processor.process(job);

    expect(email.sent).toHaveLength(1);
    const after = await fixtures.query(`SELECT sent_at, attempts FROM notifications_outbox`);
    expect(after.rows[0]).toMatchObject({ attempts: 2 });
    expect(after.rows[0].sent_at).not.toBeNull();
  });

  describe('REQ-003B: household thresholds', () => {
    it('AC5: a household that never touched the setting has 80 and 100', async () => {
      expect(await getSettings.execute({ userId: F.ann, householdId: F.householdId })).toEqual({
        overBudgetThresholds: [80, 100],
      });
    });

    it('AC1: the owner saves thresholds, stored sorted per household and read back', async () => {
      const saved = await saveSettings.execute({
        userId: F.ann,
        householdId: F.householdId,
        overBudgetThresholds: [150, 50],
      });

      expect(saved.overBudgetThresholds).toEqual([50, 150]);
      expect(await thresholdRepo.find(F.householdId)).toEqual([50, 150]);
    });

    it('AC2: an invalid list is rejected and nothing is saved', async () => {
      await expect(
        saveSettings.execute({
          userId: F.ann,
          householdId: F.householdId,
          overBudgetThresholds: [80, 80],
        }),
      ).rejects.toThrow('INVALID_OVER_BUDGET_THRESHOLDS');

      expect(await thresholdRepo.find(F.householdId)).toEqual([80, 100]);
    });

    it('a member cannot read or change the thresholds, and another household is untouched', async () => {
      await expect(
        saveSettings.execute({
          userId: F.bob,
          householdId: F.householdId,
          overBudgetThresholds: [10],
        }),
      ).rejects.toThrow('HOUSEHOLD_OWNER_REQUIRED');
      await expect(
        getSettings.execute({ userId: F.bob, householdId: F.householdId }),
      ).rejects.toThrow('HOUSEHOLD_OWNER_REQUIRED');

      const other = HouseholdId.of(uuidv7());
      await fixtures.query(
        `INSERT INTO households (id, name, base_currency) VALUES ($1, 'o', 'PLN')`,
        [other],
      );
      await expect(
        saveSettings.execute({ userId: F.ann, householdId: other, overBudgetThresholds: [10] }),
      ).rejects.toThrow('HOUSEHOLD_OWNER_REQUIRED');
      expect(await thresholdRepo.find(other)).toEqual([80, 100]);
    });

    it('AC3: the job sends at the saved levels, each once per category and period', async () => {
      await saveSettings.execute({
        userId: F.ann,
        householdId: F.householdId,
        overBudgetThresholds: [50, 150],
      });

      await mapTo(await ingestRow('2026-11-03', 'b-1', 400), F.novPersonalGroceries);
      expect(await dispatchPending()).toHaveLength(0);
      await mapTo(await ingestRow('2026-11-04', 'b-2', 150), F.novPersonalGroceries);
      await mapTo(await ingestRow('2026-11-05', 'b-3', 50), F.novPersonalGroceries);
      expect(await dispatchPending()).toHaveLength(1);
      await mapTo(await ingestRow('2026-11-06', 'b-4', 1000), F.novPersonalGroceries);

      expect((await dispatchPending()).map((mail) => mail.subject)).toEqual([
        'Budget alert — Power Budget',
        'Over Budget Alert — Power Budget',
      ]);
      await mapTo(await ingestRow('2026-11-07', 'b-5', 10), F.novPersonalGroceries);
      expect(await dispatchPending()).toHaveLength(2);
    });

    it('AC4: a change mid-period does not resend a sent level and sends a new crossed level once', async () => {
      await mapTo(await ingestRow('2026-11-03', 'c-1', 900), F.novPersonalGroceries);
      expect(await dispatchPending()).toHaveLength(1);

      await saveSettings.execute({
        userId: F.ann,
        householdId: F.householdId,
        overBudgetThresholds: [60, 80],
      });
      await mapTo(await ingestRow('2026-11-04', 'c-2', 10), F.novPersonalGroceries);
      expect(await dispatchPending()).toHaveLength(2);
      await mapTo(await ingestRow('2026-11-05', 'c-3', 10), F.novPersonalGroceries);

      expect(await dispatchPending()).toHaveLength(2);
      expect(await outboxKinds()).toEqual(['over_budget_warning', 'over_budget_warning']);
    });
  });

  it('F1: saving a threshold the spend already crossed sends it without another transaction or plan edit', async () => {
    await mapTo(await ingestRow('2026-11-03', 'f-1', 900), F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(1);

    await asHousehold(() =>
      saveSettings.execute({
        userId: F.ann,
        householdId: F.householdId,
        overBudgetThresholds: [60, 80],
      }),
    );

    expect(await dispatchPending()).toHaveLength(2);
    expect(await outboxKinds()).toEqual(['over_budget_warning', 'over_budget_warning']);
  });

  it('F4: a check that failed after the save stays pending and the retry sends the crossed level once', async () => {
    await mapTo(await ingestRow('2026-11-03', 'g-1', 900), F.novPersonalGroceries);
    expect(await dispatchPending()).toHaveLength(1);

    await asHousehold(() =>
      saveWithFailingCheck.execute({
        userId: F.ann,
        householdId: F.householdId,
        overBudgetThresholds: [60, 80],
      }),
    );

    expect(await thresholdRepo.findPendingEvaluation(10, null)).toEqual([F.householdId]);
    expect(await dispatchPending()).toHaveLength(1);

    await asWorker(() => retryPending.execute());

    expect(await thresholdRepo.findPendingEvaluation(10, null)).toEqual([]);
    expect(await dispatchPending()).toHaveLength(2);
    await asWorker(() => retryPending.execute());
    expect(await dispatchPending()).toHaveLength(2);
  });

  it('F5: a check of an older save A cannot clear the pending mark of a later A -> B -> A', async () => {
    const first = await thresholdRepo.save(F.householdId, [60, 80]);
    await thresholdRepo.save(F.householdId, [80, 100]);
    await thresholdRepo.save(F.householdId, [60, 80]);

    await thresholdRepo.markEvaluated(F.householdId, first);

    expect(await thresholdRepo.findPendingEvaluation(10, null)).toEqual([F.householdId]);
    expect(await thresholdRepo.findPendingEvaluation(10, F.householdId)).toEqual([]);
    await thresholdRepo.markEvaluated(
      F.householdId,
      await thresholdRepo.saveVersion(F.householdId),
    );
    expect(await thresholdRepo.findPendingEvaluation(10, null)).toEqual([]);
  });

  it('F2: custom levels name their own percentage in the email, a 1 % level is not "almost used"', async () => {
    await saveSettings.execute({
      userId: F.ann,
      householdId: F.householdId,
      overBudgetThresholds: [1, 120],
    });
    await mapTo(await ingestRow('2026-11-03', 'g-1', 1300), F.novPersonalGroceries);

    const mails = await dispatchPending();

    expect(mails.map((mail) => mail.subject)).toEqual([
      'Budget alert — Power Budget',
      'Over Budget Alert — Power Budget',
    ]);
    expect(mails[0]?.html).toContain('Budget alert: 1% of plan reached');
    expect(mails[0]?.html).not.toContain('almost used');
    expect(mails[1]?.html).toContain('has reached 120% of the planned amount');
  });

  it('positive control: without the evaluator wiring no email is queued', async () => {
    await mapTo(await ingestRow('2026-11-03', 'a-1', 900), F.novPersonalGroceries, controlMap);

    expect(await outboxKinds()).toEqual([]);
  });

  async function bulkMapAs(id: TransactionId, item: PlannedItemId): Promise<void> {
    await asHousehold(() =>
      bulkMap.execute({
        mappings: [{ transactionId: id, plannedItemId: item }],
        by: F.ann,
        householdId: F.householdId,
      }),
    );
  }

  describe('REQ-003C: a changed planned amount re-arms the email', () => {
    const key = (level: number): string => `${F.novPersonal}:${F.novPersonalGroceries}:${level}`;

    async function spend900AndGetTheFirstWarning(): Promise<void> {
      await mapTo(await ingestRow('2026-11-03', 'c-1', 900), F.novPersonalGroceries);
      expect(await dispatchPending()).toHaveLength(1);
      expect(await queued()).toEqual(['over_budget_warning@1000.00']);
    }

    it('AC1: after a sent level the amount changes and the line is still over it: one new email', async () => {
      await spend900AndGetTheFirstWarning();

      await setAmount(1100);

      expect(await dispatchPending()).toHaveLength(2);
      expect(await queued()).toEqual([
        'over_budget_warning@1000.00',
        'over_budget_warning@1100.00',
      ]);
      expect(await dedupeKeys()).toEqual([key(80), `${key(80)}:1`]);
      expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: false });
    });

    it('AC1: a new amount the spend no longer reaches sends nothing', async () => {
      await spend900AndGetTheFirstWarning();

      await setAmount(2000);

      expect(await dispatchPending()).toHaveLength(1);
      expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: false });
    });

    it('AC2: no repeat without an amount change (note edit, same amount, remap, another check)', async () => {
      await spend900AndGetTheFirstWarning();

      await asHousehold(() =>
        updateItem.execute({
          planId: F.novPersonal,
          itemId: F.novPersonalGroceries,
          patch: { note: 'weekly shop' },
          userId: F.ann,
          householdId: F.householdId,
        }),
      );
      await setAmount(1000);
      await mapTo(await ingestRow('2026-11-04', 'c-2', 10), F.novPersonalGroceries);
      await asHousehold(() =>
        evaluator.evaluatePlan({ planId: F.novPersonal, householdId: F.householdId }),
      );
      await asWorker(() => retryPending.execute());

      expect(await dispatchPending()).toHaveLength(1);
      expect(await dedupeKeys()).toEqual([key(80)]);
      expect(await episodeOfGroceries()).toEqual({ episode: 0, pending: false });
    });

    it('AC2: several edits before the check send one email, for the final amount', async () => {
      await spend900AndGetTheFirstWarning();

      await setAmount(1200, updateItemUnchecked);
      await setAmount(950, updateItemUnchecked);
      await setAmount(1050, updateItemUnchecked);
      expect(await queued()).toEqual(['over_budget_warning@1000.00']);
      expect(await episodeOfGroceries()).toEqual({ episode: 3, pending: true });

      await asWorker(() => retryPending.execute());

      expect(await dispatchPending()).toHaveLength(2);
      expect(await queued()).toEqual([
        'over_budget_warning@1000.00',
        'over_budget_warning@1050.00',
      ]);
      expect(await dedupeKeys()).toEqual([key(80), `${key(80)}:3`]);
    });

    it('AC3: raising then restoring, and lowering then restoring, each checked amount is its own episode', async () => {
      await spend900AndGetTheFirstWarning();

      await setAmount(2000);
      expect(await dispatchPending()).toHaveLength(1);
      await setAmount(1000);
      expect(await dispatchPending()).toHaveLength(2);
      await setAmount(900);
      expect(await dispatchPending()).toHaveLength(4);
      await setAmount(1000);

      expect(await dispatchPending()).toHaveLength(5);
      expect(await queued()).toEqual([
        'over_budget_warning@1000.00',
        'over_budget_warning@1000.00',
        'over_budget_warning@900.00',
        'over_budget@900.00',
        'over_budget_warning@1000.00',
      ]);
      expect(await dedupeKeys()).toEqual([
        key(80),
        `${key(80)}:2`,
        `${key(80)}:3`,
        `${key(100)}:3`,
        `${key(80)}:4`,
      ]);
    });

    it('AC4: the pending mark is stored with the amount, and a failed write stores neither', async () => {
      await setAmount(900, updateItemUnchecked);

      const stored = await fixtures.query<{ amount_minor: string }>(
        `SELECT amount_minor FROM planned_items WHERE id = $1`,
        [F.novPersonalGroceries],
      );
      expect(stored.rows[0]?.amount_minor).toBe('90000');
      expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: true });

      // The version row of an unknown user breaks its foreign key: the whole write rolls back.
      await expect(
        asHousehold(() =>
          updateItemUnchecked.execute({
            planId: F.novPersonal,
            itemId: F.novPersonalGroceries,
            patch: { amount: Money.of(50000n, 'PLN') },
            userId: UserId.of(uuidv7()),
            householdId: F.householdId,
          }),
        ),
      ).rejects.toThrow();
      const after = await fixtures.query<{ amount_minor: string }>(
        `SELECT amount_minor FROM planned_items WHERE id = $1`,
        [F.novPersonalGroceries],
      );
      expect(after.rows[0]?.amount_minor).toBe('90000');
      expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: true });
    });

    it('AC4: a check that did not run stays pending and is retried until it is done, then sends once', async () => {
      await spend900AndGetTheFirstWarning();
      await setAmount(900, updateItemUnchecked);
      const pendingPlan = [{ planId: F.novPersonal, householdId: F.householdId }];
      expect(await asWorker(() => episodeRepo.findPendingPlans(10, null))).toEqual(pendingPlan);

      const retryThatFails = new RetryPendingOverBudgetEvaluationsUseCase(
        thresholdRepo,
        noopOverBudgetEvaluator,
        episodeRepo,
      );
      await asWorker(() => retryThatFails.execute());
      await asWorker(() => retryThatFails.execute());
      expect(await asWorker(() => episodeRepo.findPendingPlans(10, null))).toEqual(pendingPlan);
      expect(await dispatchPending()).toHaveLength(1);

      await asWorker(() => retryPending.execute());

      expect(await asWorker(() => episodeRepo.findPendingPlans(10, null))).toEqual([]);
      expect(await asWorker(() => episodeRepo.findPendingPlans(10, F.novPersonal))).toEqual([]);
      expect(await dispatchPending()).toHaveLength(3);
      expect(await queued()).toEqual([
        'over_budget_warning@1000.00',
        'over_budget_warning@900.00',
        'over_budget@900.00',
      ]);
      await asWorker(() => retryPending.execute());
      expect(await dispatchPending()).toHaveLength(3);
    });

    it('AC4: an archived plan with an unchecked amount is not retried', async () => {
      await setAmount(900, updateItemUnchecked);
      await fixtures.query(`UPDATE plans SET archived_at = now() WHERE id = $1`, [F.novPersonal]);

      expect(await asWorker(() => episodeRepo.findPendingPlans(10, null))).toEqual([]);
    });

    it.each(['before', 'after'] as const)(
      'AC5: an edit landing %s the check reads the actuals sends no stale email and the final amount once',
      async (moment) => {
        await spend900AndGetTheFirstWarning();
        let edited = false;
        const editOnce = async (): Promise<void> => {
          if (!edited) {
            edited = true;
            await setAmount(900, updateItemUnchecked);
          }
        };
        if (moment === 'before') {
          beforeActualsRead = editOnce;
        } else {
          afterActualsRead = editOnce;
        }

        await asHousehold(() =>
          racingEvaluator.evaluatePlan({ planId: F.novPersonal, householdId: F.householdId }),
        );

        expect(edited).toBe(true);
        expect(await queued()).toEqual(['over_budget_warning@1000.00']);
        expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: true });

        await asWorker(() => retryPending.execute());

        expect(await dispatchPending()).toHaveLength(3);
        expect(await queued()).toEqual([
          'over_budget_warning@1000.00',
          'over_budget_warning@900.00',
          'over_budget@900.00',
        ]);
        expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: false });
      },
    );

    it.each([
      { newAmount: 2000, expected: [] },
      { newAmount: 950, expected: ['over_budget_warning@950.00'] },
    ])(
      'AC5: an edit to $newAmount that is checked after the second episode read keeps the older amount out of the outbox',
      async ({ newAmount, expected }) => {
        await mapTo(await ingestRow('2026-11-03', 'a-1', 900), F.novPersonalGroceries, controlMap);
        let reads = 0;
        afterEpisodeRead = async (): Promise<void> => {
          reads += 1;
          if (reads === 2) {
            // The edit and the full check of the new amount, before the older check queues.
            await setAmount(newAmount);
          }
        };

        await asHousehold(() =>
          lateRacingEvaluator.evaluatePlan({ planId: F.novPersonal, householdId: F.householdId }),
        );

        expect(reads).toBe(2);
        expect(await queued()).toEqual(expected);
        expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: false });
      },
    );

    it('AC5: an edit of the amount waits for an over-budget email that is being queued', async () => {
      const notification = {
        householdId: F.householdId,
        recipientUserId: F.ann,
        kind: 'over_budget_warning' as const,
        dedupeKey: key(80),
        payload: { planned: '1000.00' },
      };
      const current = {
        plannedItemId: F.novPersonalGroceries,
        householdId: F.householdId,
        episode: 0,
      };
      // An uncommitted row with the same key holds the outbox insert back, inside its lock.
      const blocker = await fixtures.connect();
      const done: string[] = [];
      try {
        await blocker.query('BEGIN');
        await blocker.query(
          `INSERT INTO notifications_outbox (id, household_id, recipient_user_id, kind, dedupe_key, payload)
           VALUES ($1, $2, $3, 'over_budget_warning', $4, '{}')`,
          [uuidv7(), F.householdId, F.ann, key(80)],
        );
        const queueing = outbox.enqueueForEpisode(notification, current).then((written) => {
          done.push(`queued:${written}`);
        });
        await pause(300);
        const editing = setAmount(900, updateItemUnchecked).then(() => {
          done.push('edited');
        });
        await pause(300);
        expect(done).toEqual([]);

        await blocker.query('ROLLBACK');
        await queueing;
        await editing;
      } finally {
        blocker.release();
      }

      expect(done).toEqual(['queued:true', 'edited']);
      expect(await queued()).toEqual(['over_budget_warning@1000.00']);
      expect(await episodeOfGroceries()).toEqual({ episode: 1, pending: true });
    });

    it('AC5: an email for an amount is not queued once an edit of that amount is under way', async () => {
      const notification = {
        householdId: F.householdId,
        recipientUserId: F.ann,
        kind: 'over_budget_warning' as const,
        dedupeKey: key(80),
        payload: { planned: '1000.00' },
      };
      const scope = { plannedItemId: F.novPersonalGroceries, householdId: F.householdId };
      const editor = await fixtures.connect();
      const done: string[] = [];
      try {
        await editor.query('BEGIN');
        await editor.query(
          `UPDATE planned_items SET over_budget_episode = over_budget_episode + 1 WHERE id = $1`,
          [F.novPersonalGroceries],
        );
        const queueing = outbox
          .enqueueForEpisode(notification, { ...scope, episode: 0 })
          .then((written) => {
            done.push(`queued:${written}`);
          });
        await pause(300);
        expect(done).toEqual([]);

        await editor.query('COMMIT');
        await queueing;
      } finally {
        editor.release();
      }

      expect(done).toEqual(['queued:false']);
      expect(await queued()).toEqual([]);
    });

    it('AC5: the guarded write passes row level security for a household request and for the worker', async () => {
      const current = { plannedItemId: F.novPersonalGroceries, householdId: F.householdId };
      const notification = {
        householdId: F.householdId,
        recipientUserId: F.ann,
        kind: 'over_budget_warning' as const,
        payload: { planned: '1000.00' },
      };

      expect(
        await asHousehold(() =>
          appOutbox.enqueueForEpisode(
            { ...notification, dedupeKey: key(80) },
            { ...current, episode: 0 },
          ),
        ),
      ).toBe(true);
      expect(
        await asWorker(() =>
          appOutbox.enqueueForEpisode(
            { ...notification, dedupeKey: key(100) },
            { ...current, episode: 0 },
          ),
        ),
      ).toBe(true);
      expect(
        await asWorker(() =>
          appOutbox.enqueueForEpisode(
            { ...notification, dedupeKey: `${key(80)}:7` },
            { ...current, episode: 7 },
          ),
        ),
      ).toBe(false);
      expect(await dedupeKeys()).toEqual([key(80), key(100)]);
    });

    it('AC5: a check that read an older amount cannot clear the mark of a later edit', async () => {
      await setAmount(900, updateItemUnchecked);
      const scope = { householdId: F.householdId };
      const read = await asHousehold(() => episodeRepo.listByPlan(F.novPersonal, scope));
      expect(read).toEqual([{ plannedItemId: F.novPersonalGroceries, episode: 1, pending: true }]);
      await setAmount(800, updateItemUnchecked);

      await asHousehold(() => episodeRepo.markEvaluated(F.novPersonalGroceries, 1, scope));
      expect(await episodeOfGroceries()).toEqual({ episode: 2, pending: true });

      await asHousehold(() => episodeRepo.markEvaluated(F.novPersonalGroceries, 2, scope));
      expect(await episodeOfGroceries()).toEqual({ episode: 2, pending: false });
    });

    it('AC5: a row queued by the older code (key without episode) is delivered, not duplicated, and re-armed by an edit', async () => {
      // The row exactly as #371 wrote it: dedupe key plan:item:level, payload of OverBudgetPayload.
      await fixtures.query(
        `INSERT INTO notifications_outbox (id, household_id, recipient_user_id, kind, dedupe_key, payload)
         VALUES ($1, $2, $3, 'over_budget_warning', $4, $5)`,
        [
          uuidv7(),
          F.householdId,
          F.ann,
          key(80),
          JSON.stringify({
            name: 'Ann',
            category: 'Groceries',
            amount: '900.00',
            planned: '1000.00',
            percent: 80,
            planName: 'Nov personal',
            currency: 'PLN',
          }),
        ],
      );

      await mapTo(await ingestRow('2026-11-03', 'o-1', 900), F.novPersonalGroceries);

      expect(await dedupeKeys()).toEqual([key(80)]);
      const mails = await dispatchPending();
      expect(mails).toHaveLength(1);
      expect(mails[0]?.html).toContain('Budget alert: 80% of plan reached');

      await setAmount(1100);

      expect(await dispatchPending()).toHaveLength(2);
      expect(await dedupeKeys()).toEqual([key(80), `${key(80)}:1`]);
    });
  });
});
