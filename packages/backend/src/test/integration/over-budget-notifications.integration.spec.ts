import 'reflect-metadata';
import { join } from 'node:path';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Pool } from 'pg';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { runCollectingRows } from '../../infrastructure/notifications/AttemptRows.js';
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
  ShareScope,
} from '../../domain/notifications/ports.js';
import { SetAccountPersonalUseCase } from '../../application/bank/use-cases/SetAccountPersonalUseCase.js';
import { sql } from 'drizzle-orm';
import {
  HouseholdLockClosedError,
  HouseholdLockLostError,
  HouseholdNotifyLock,
  type LockFence,
} from '../../infrastructure/database/HouseholdNotifyLock.js';
import { DrizzleAccountRepository } from '../../infrastructure/bank/DrizzleAccountRepository.js';
import type { RawTransaction } from '../../domain/bank/entities.js';
import { InMemoryEmailChannel } from '../doubles/InMemoryEmailChannel.js';
import type {
  EmailChannel,
  EmailMessage,
  TemplateRenderer,
} from '../../domain/notifications/ports.js';
import {
  getDb,
  getHouseholdLock,
  getPool,
  resetState,
  startContainers,
  stopContainers,
} from './setup.js';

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

/** Send blocks until the test settles it, so a test controls what happens while a send is in flight. */
interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

function deferred(): Deferred {
  const handlers = { resolve: () => undefined, reject: (error: Error) => void error };
  const promise = new Promise<void>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });

  return { promise, resolve: () => handlers.resolve(), reject: (error) => handlers.reject(error) };
}

class GatedEmailChannel implements EmailChannel {
  readonly sent: EmailMessage[] = [];
  private readonly entered = deferred();
  private readonly gate = deferred();

  get reached(): Promise<void> {
    return this.entered.promise;
  }

  async send(message: EmailMessage): Promise<void> {
    this.entered.resolve();
    await this.gate.promise;
    this.sent.push(message);
  }

  release(): void {
    this.gate.resolve();
  }

  fail(error: Error): void {
    this.gate.reject(error);
  }
}

/** The same repository with the household lock turned into a no-op: the positive control of the lock tests. */
class UnlockedAccountRepository extends DrizzleAccountRepository {
  protected override lockHousehold<T>(
    _householdId: HouseholdId,
    work: (fence: LockFence | null) => Promise<T>,
  ): Promise<T> {
    return work(null);
  }
}

class UnlockedNotificationRepository extends DrizzleNotificationRepository {
  override async withHouseholdLock<T>(
    _householdId: HouseholdId,
    work: (assertHeld: () => void) => Promise<T>,
  ): Promise<T> {
    return work(() => undefined);
  }
}

/** The household row lock of the evaluation removed: only the advisory lock (which can be lost) remains. */
class UnsharedNotificationRepository extends DrizzleNotificationRepository {
  override async withHouseholdShare<T>(
    _scope: ShareScope,
    work: (assertHeld: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return work(() => Promise.resolve());
  }
}

/** The share without the lost-lock protection: no probe, no discard, no retry; the loss is ignored. */
class UnprobedNotificationRepository extends DrizzleNotificationRepository {
  constructor(
    db: NodePgDatabase<typeof schema>,
    private readonly shareLock: HouseholdNotifyLock,
  ) {
    super(db, shareLock);
  }

  override async withHouseholdShare<T>(
    scope: ShareScope,
    work: (assertHeld: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    const results: T[] = [];
    await this.shareLock
      .shareRow(
        scope.householdId,
        async () => {
          results.push(await work(() => Promise.resolve()));
        },
        () => Promise.resolve(),
      )
      .catch((error: unknown) =>
        error instanceof HouseholdLockLostError ? undefined : Promise.reject(error),
      );

    return results[0]!;
  }
}

/** Renders for real, then kills the lock session: the lock is gone between rendering and sending. */
class LockDroppingRenderer implements TemplateRenderer {
  constructor(
    private readonly real: TemplateRenderer,
    private readonly drop: () => Promise<void>,
  ) {}

  async render(...args: Parameters<TemplateRenderer['render']>): Promise<string> {
    const html = await this.real.render(...args);
    await this.drop();

    return html;
  }
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let fixtures: Pool;
let appPool: Pool;
let appDatabaseUrl: string;
let adminDatabaseUrl: string;
let F: Fixture;
let email: InMemoryEmailChannel;
let processor: DispatchNotificationProcessor;
let notificationRepo: DrizzleNotificationRepository;
let ingest: IngestBankTransactionsUseCase;
let mapUseCase: MapTransactionUseCase;
let bulkMap: BulkMapTransactionsUseCase;
let updateItem: UpdatePlannedItemUseCase;
let controlMap: MapTransactionUseCase;
let setAccountPersonal: SetAccountPersonalUseCase;
let buildToggle: (repo: DrizzleAccountRepository) => SetAccountPersonalUseCase;
let accountRepo: DrizzleAccountRepository;
let unlockedAccountRepo: UnlockedAccountRepository;
let unlockedRepo: UnlockedNotificationRepository;
let realEnqueue: EnqueueNotificationUseCase;
let buildEvaluator: (
  repo: DrizzleNotificationRepository,
  detector: OverBudgetDetectorUseCase,
) => EvaluateOverBudgetUseCase;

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
let buildRacingEvaluator: (repo: DrizzleNotificationRepository) => EvaluateOverBudgetUseCase;
let racingEvaluator: EvaluateOverBudgetUseCase;
let beforeActualsRead: () => Promise<void>;
let afterActualsRead: () => Promise<void>;
/** An evaluator whose reads of the amount episodes can be followed by another write. */
let lateRacingEvaluator: EvaluateOverBudgetUseCase;
let afterEpisodeRead: () => Promise<void>;
let outbox: NotificationOutbox;
/** The outbox on the application role, so row level security applies as in production. */
let appOutbox: NotificationOutbox;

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
    appDatabaseUrl = containers.appDatabaseUrl;
    adminDatabaseUrl = containers.databaseUrl;
    appPool = ScopedPool.create({ connectionString: containers.appDatabaseUrl, max: 1 }, null);
    const db = drizzle(appPool, { schema });
    const adminDb = getDb();
    const txRepo = new DrizzleTransactionRepository(db);
    const mappings = new DrizzleMappingRepository(db);
    const rules = new DrizzleMerchantRuleRepository(db);
    const items = new DrizzlePlannedItemResolver(db);
    const planItems = new DrizzlePlannedItemRepository(db);
    const planRepo = new DrizzlePlanRepository(db);
    notificationRepo = new DrizzleNotificationRepository(adminDb, getHouseholdLock());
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
    realEnqueue = new EnqueueNotificationUseCase(outbox);
    buildRacingEvaluator = (repo) =>
      new EvaluateOverBudgetUseCase(
        planRepo,
        planItems,
        racingActuals,
        categoryRepo,
        repo,
        thresholdRepo,
        episodeRepo,
        detector,
        { now: () => NOW },
        failLoudly,
      );
    buildEvaluator = (repo, enqueuer) =>
      new EvaluateOverBudgetUseCase(
        planRepo,
        planItems,
        actuals,
        categoryRepo,
        repo,
        thresholdRepo,
        episodeRepo,
        enqueuer,
        { now: () => NOW },
        failLoudly,
      );
    saveSettings = new UpdateHouseholdNotificationSettingsUseCase(thresholdRepo, access, evaluator);
    buildToggle = (repo) => new SetAccountPersonalUseCase(repo, evaluator);
    accountRepo = new DrizzleAccountRepository(db, getHouseholdLock());
    setAccountPersonal = buildToggle(accountRepo);
    unlockedAccountRepo = new UnlockedAccountRepository(db, getHouseholdLock());
    unlockedRepo = new UnlockedNotificationRepository(adminDb, getHouseholdLock());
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

  it('ACC-001: a personal account sends no household email, still emails its owner for a personal plan, and sharing it again sends the household email', async () => {
    async function setPersonal(isPersonal: boolean): Promise<void> {
      await asHousehold(() =>
        setAccountPersonal.execute({
          userId: F.ann,
          householdId: F.householdId,
          accountId: F.accountId,
          isPersonal,
        }),
      );
    }
    await setPersonal(true);

    await bulkMapAs(await ingestRow('2026-11-03', 'h-1', 900), F.novHouseholdRent);
    expect(await dispatchPending()).toHaveLength(0);

    await mapTo(await ingestRow('2026-11-04', 'p-1', 900), F.novPersonalGroceries);
    expect((await dispatchPending()).map((mail) => mail.to)).toEqual([`ann-${F.ann}@example.com`]);

    await setPersonal(false);
    const sent = await dispatchPending();
    expect(sent.map((mail) => mail.to).sort()).toEqual(
      [`ann-${F.ann}@example.com`, `ann-${F.ann}@example.com`, `bob-${F.bob}@example.com`].sort(),
    );
  });

  it('ACC-001: marking the account personal drops household emails queued earlier, so the partner never gets its amounts', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    // Control: the email for the household plan is queued (not sent yet) before the toggle.
    expect((await outboxKinds()).length).toBeGreaterThan(0);

    await asHousehold(() =>
      setAccountPersonal.execute({
        userId: F.ann,
        householdId: F.householdId,
        accountId: F.accountId,
        isPersonal: true,
      }),
    );

    expect(await outboxKinds()).toEqual([]);
    expect(await dispatchPending()).toHaveLength(0);
  });

  async function firstPendingJob(): Promise<Job<DispatchNotificationJobPayload>> {
    const { rows } = await fixtures.query<{ id: string }>(
      `SELECT id FROM notifications_outbox WHERE sent_at IS NULL AND failed_at IS NULL ORDER BY created_at LIMIT 1`,
    );

    return createMock<Job<DispatchNotificationJobPayload>>({ data: { outboxId: rows[0]?.id } });
  }

  async function toggleWhileSending(
    accountRepo: DrizzleAccountRepository,
  ): Promise<{ toggledWhileSending: boolean; delivered: number }> {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    const gate = new GatedEmailChannel();
    const sender = new DispatchNotificationProcessor(
      notificationRepo,
      gate,
      new MjmlTemplateRenderer(TEMPLATE_DIR),
    );
    const dispatch = sender.process(await firstPendingJob());
    await gate.reached;
    const toggle = asHousehold(() =>
      buildToggle(accountRepo).execute({
        userId: F.ann,
        householdId: F.householdId,
        accountId: F.accountId,
        isPersonal: true,
      }),
    );
    await pause(400);
    const { rows } = await fixtures.query<{ is_personal: boolean }>(
      `SELECT is_personal FROM bank_accounts WHERE id = $1`,
      [F.accountId],
    );
    const toggledWhileSending = rows[0]?.is_personal === true;
    gate.release();
    await dispatch;
    await toggle;

    return { toggledWhileSending, delivered: gate.sent.length };
  }

  it('ACC-001 lock: a toggle waits for a send in flight, then re-checks, so no email keeps the personal amounts', async () => {
    const result = await toggleWhileSending(accountRepo);

    expect(result).toEqual({ toggledWhileSending: false, delivered: 1 });
    // The toggle ran after the send: nothing is left queued with the old amounts.
    expect(await dispatchPending()).toHaveLength(0);
    const { rows } = await fixtures.query<{ n: string }>(
      `SELECT count(*) AS n FROM notifications_outbox WHERE sent_at IS NULL AND failed_at IS NULL`,
    );
    expect(rows[0]?.n).toBe('0');
  });

  it('ACC-001 lock, positive control: without the lock the toggle commits while the send is in flight', async () => {
    const result = await toggleWhileSending(unlockedAccountRepo);

    expect(result.toggledWhileSending).toBe(true);
  });

  async function discardQueuedOverBudget(): Promise<void> {
    await fixtures.query(
      `DELETE FROM notifications_outbox WHERE household_id = $1 AND sent_at IS NULL AND failed_at IS NULL AND kind IN ('over_budget_warning', 'over_budget')`,
      [F.householdId],
    );
  }

  async function toggleBetweenClaimAndSend(repo: DrizzleNotificationRepository): Promise<number> {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    const sender = new DispatchNotificationProcessor(
      repo,
      email,
      new MjmlTemplateRenderer(TEMPLATE_DIR),
    );
    const taken = deferred();
    const mayCommit = deferred();
    // The toggle holds the lock; the dispatcher claims the row meanwhile.
    const toggle = notificationRepo.withHouseholdLock(F.householdId, async () => {
      taken.resolve();
      await mayCommit.promise;
      await fixtures.query(`UPDATE bank_accounts SET is_personal = true WHERE id = $1`, [
        F.accountId,
      ]);
      await discardQueuedOverBudget();
    });
    await taken.promise;
    const dispatch = sender.process(await firstPendingJob());
    await pause(400);
    mayCommit.resolve();
    await toggle;
    await dispatch;

    return email.sent.length;
  }

  it('ACC-001 lock: a row claimed before the toggle commits is never sent', async () => {
    expect(await toggleBetweenClaimAndSend(notificationRepo)).toBe(0);
  });

  it('ACC-001 lock, positive control: without the lock the claimed row is sent after the flag changed', async () => {
    expect(await toggleBetweenClaimAndSend(unlockedRepo)).toBe(1);
  });

  it('ACC-001 lock: the lock is released when the send fails', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    const gate = new GatedEmailChannel();
    const sender = new DispatchNotificationProcessor(
      notificationRepo,
      gate,
      new MjmlTemplateRenderer(TEMPLATE_DIR),
    );
    const dispatch = sender.process(await firstPendingJob());
    await gate.reached;
    let acquired = false;
    const waiting = notificationRepo.withHouseholdLock(F.householdId, async () => {
      acquired = true;
    });
    await pause(400);
    // Control: while the send is in flight the lock is held.
    expect(acquired).toBe(false);

    gate.fail(new Error('smtp down'));

    await expect(dispatch).rejects.toThrow('smtp down');
    await waiting;
    expect(acquired).toBe(true);
  });

  /**
   * The real toggle, paused right before its commit (writes done, fence passed, household row held
   * FOR UPDATE), with its advisory lock then lost. `concurrent` is a real caller (another process,
   * so its own lock object) that runs while the toggle is parked.
   */
  async function whileToggleIsParkedWithLostLock(
    concurrent: (lock: HouseholdNotifyLock) => Promise<void>,
  ): Promise<boolean> {
    const atCommit = deferred();
    const release = deferred();
    class ParkedToggleRepository extends DrizzleAccountRepository {
      protected override async assertFenceHeld(
        ...args: Parameters<DrizzleAccountRepository['assertFenceHeld']>
      ): Promise<void> {
        await super.assertFenceHeld(...args);
        await dropLockSessions();
        atCommit.resolve();
        await release.promise;
      }
    }
    const togglePool = ScopedPool.create({ connectionString: appDatabaseUrl, max: 2 }, null);
    const otherProcess = new HouseholdNotifyLock(appDatabaseUrl);
    try {
      const toggling = asHousehold(() =>
        buildToggle(
          new ParkedToggleRepository(drizzle(togglePool, { schema }), getHouseholdLock()),
        ).execute({
          userId: F.ann,
          householdId: F.householdId,
          accountId: F.accountId,
          isPersonal: true,
        }),
      ).catch((error: unknown) =>
        error instanceof HouseholdLockLostError ? null : Promise.reject(error),
      );
      await atCommit.promise;
      const running = concurrent(otherProcess);
      await pause(500);
      release.resolve();
      await toggling;
      await running;
      const { rows } = await fixtures.query<{ is_personal: boolean }>(
        `SELECT is_personal FROM bank_accounts WHERE id = $1`,
        [F.accountId],
      );

      return rows[0]?.is_personal === true;
    } finally {
      release.resolve();
      await otherProcess.close();
      await togglePool.end();
    }
  }

  async function evaluateWhileParked(
    build: (lock: HouseholdNotifyLock) => DrizzleNotificationRepository,
  ): Promise<{ queued: number; toggled: boolean }> {
    await mapTo(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent, controlMap);
    const toggled = await whileToggleIsParkedWithLostLock((lock) => {
      const evaluator = buildEvaluator(build(lock), new OverBudgetDetectorUseCase(realEnqueue));

      return asHousehold(() => evaluator.evaluateHousehold({ householdId: F.householdId })).then(
        () => undefined,
      );
    });

    return { queued: (await outboxKinds()).length, toggled };
  }

  const sharing = (lock: HouseholdNotifyLock) => new DrizzleNotificationRepository(getDb(), lock);
  const unsharing = (lock: HouseholdNotifyLock) =>
    new UnsharedNotificationRepository(getDb(), lock);

  it('ACC-001 F1+F2 evaluation: with the advisory lock lost after the toggle fence check, a check started during the uncommitted toggle waits on the household row and queues nothing for the personal account', async () => {
    expect(await evaluateWhileParked(sharing)).toEqual({ queued: 0, toggled: true });
  });

  it('ACC-001 F1 mutation control: without the FOR SHARE row lock the check queues the stale row after the toggle discarded the queue', async () => {
    const outcome = await evaluateWhileParked(unsharing);

    expect(outcome.toggled).toBe(true);
    expect(outcome.queued).toBeGreaterThan(0);
  });

  it('ACC-001 F2 toggle: the advisory lock lost during the writes rolls the toggle back (fence is the last statement before the commit)', async () => {
    const blocker = await fixtures.connect();
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    try {
      await blocker.query('BEGIN');
      await blocker.query(`SELECT 1 FROM bank_accounts WHERE id = $1 FOR UPDATE`, [F.accountId]);
      const toggling = asHousehold(() =>
        buildToggle(new DrizzleAccountRepository(drizzle(appPool, { schema }), lock)).execute({
          userId: F.ann,
          householdId: F.householdId,
          accountId: F.accountId,
          isPersonal: true,
        }),
      );
      const outcome = expect(toggling).rejects.toBeInstanceOf(HouseholdLockLostError);
      // The toggle holds the lock and waits on the account row, i.e. inside its writes.
      await pause(400);
      await dropLockSessions();
      await blocker.query('ROLLBACK');
      await outcome;
      const { rows } = await fixtures.query<{ is_personal: boolean }>(
        `SELECT is_personal FROM bank_accounts WHERE id = $1`,
        [F.accountId],
      );
      expect(rows[0]?.is_personal).toBe(false);
    } finally {
      blocker.release();
      await lock.close();
    }
  });

  it('ACC-001 F3 lock: close() during a slow connect ends the late session, rejects the waiter and leaves no open session', async () => {
    const appName = `acc001-f3-${uuidv7()}`;
    const sessions = async (): Promise<number> => {
      const { rows } = await fixtures.query<{ n: string }>(
        `SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = $1`,
        [appName],
      );

      return Number(rows[0]?.n);
    };
    const realConnect = pg.Client.prototype.connect;
    const slow = vi.spyOn(pg.Client.prototype, 'connect').mockImplementation(async function (
      this: pg.Client,
    ) {
      await Reflect.apply(realConnect, this, []);
      await pause(600);
    });
    const lock = new HouseholdNotifyLock(appDatabaseUrl, appName);
    try {
      const waiter = lock.run(F.householdId, () => Promise.resolve());
      const outcome = expect(waiter).rejects.toBeInstanceOf(HouseholdLockClosedError);
      await pause(200);
      const closing = lock.close();
      await outcome;
      await closing;
      await pause(300);

      expect(await sessions()).toBe(0);
      await expect(lock.run(F.householdId, () => Promise.resolve())).rejects.toBeInstanceOf(
        HouseholdLockClosedError,
      );
    } finally {
      slow.mockRestore();
      await lock.close();
    }
  });

  it('ACC-001 atomic: a failing queue deletion rolls the flag back with it, so the account never turns personal with stale emails left', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    const queued = (await outboxKinds()).length;
    await fixtures.query(`
      CREATE FUNCTION acc001_block_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'acc001 crash'; END $$;
      CREATE TRIGGER acc001_block BEFORE DELETE ON notifications_outbox FOR EACH ROW EXECUTE FUNCTION acc001_block_delete();`);
    try {
      await expect(
        asHousehold(() =>
          setAccountPersonal.execute({
            userId: F.ann,
            householdId: F.householdId,
            accountId: F.accountId,
            isPersonal: true,
          }),
        ),
      ).rejects.toThrow('Failed query');
    } finally {
      await fixtures.query(
        `DROP TRIGGER acc001_block ON notifications_outbox; DROP FUNCTION acc001_block_delete();`,
      );
    }

    const { rows } = await fixtures.query<{ is_personal: boolean }>(
      `SELECT is_personal FROM bank_accounts WHERE id = $1`,
      [F.accountId],
    );
    expect(rows[0]?.is_personal).toBe(false);
    expect((await outboxKinds()).length).toBe(queued);
  });

  it('ACC-001 atomic, positive control: without the failing deletion the same toggle commits flag and deletion together', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);

    await asHousehold(() =>
      setAccountPersonal.execute({
        userId: F.ann,
        householdId: F.householdId,
        accountId: F.accountId,
        isPersonal: true,
      }),
    );

    const { rows } = await fixtures.query<{ is_personal: boolean }>(
      `SELECT is_personal FROM bank_accounts WHERE id = $1`,
      [F.accountId],
    );
    expect(rows[0]?.is_personal).toBe(true);
    expect(await outboxKinds()).toEqual([]);
  });

  const LOCK_TIMEOUT_MS = 8000;

  function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
    return Promise.race([promise, pause(ms).then((): 'timeout' => 'timeout')]);
  }

  async function lockedWorkOnPoolOfOne(households: HouseholdId[]): Promise<{
    outcome: 'done' | 'timeout';
    peaks: number[];
  }> {
    const pool = ScopedPool.create({ connectionString: appDatabaseUrl, max: 1 }, null);
    const smallDb = drizzle(pool, { schema });
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    const active = new Map<string, number>();
    const peak = new Map<string, number>();
    const work = (household: HouseholdId) => async (): Promise<void> => {
      const now = (active.get(household) ?? 0) + 1;
      active.set(household, now);
      peak.set(household, Math.max(peak.get(household) ?? 0, now));
      await smallDb.execute(sql`select 1`);
      await pause(30);
      active.set(household, (active.get(household) ?? 1) - 1);
    };
    try {
      const calls = households.flatMap((household) =>
        Array.from({ length: 12 / households.length }, () => lock.run(household, work(household))),
      );
      const all = Promise.all(calls);
      const outcome = await withTimeout(all, LOCK_TIMEOUT_MS);

      return {
        outcome: outcome === 'timeout' ? 'timeout' : 'done',
        peaks: households.map((h) => peak.get(h) ?? 0),
      };
    } finally {
      await lock.close();
      await pool.end();
    }
  }

  async function dropLockSessions(): Promise<void> {
    await fixtures.query(
      `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid <> pg_backend_pid()`,
    );
    await pause(300);
  }

  async function sessionsNamed(name: string): Promise<number> {
    const { rows } = await fixtures.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = $1`,
      [name],
    );

    return Number(rows[0]?.n);
  }

  it('ACC-001 post5c F3: a failed pid query after connect ends that client, so no session leaks', async () => {
    const appName = `acc001-post5c-f3-${uuidv7()}`;
    const realQuery = pg.Client.prototype.query;
    const failing = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
      this: pg.Client,
      ...args: Parameters<typeof realQuery>
    ) {
      if (typeof args[0] === 'string' && args[0].includes('pg_backend_pid')) {
        failing.mockRestore();

        return Promise.reject(new Error('pid query failed'));
      }

      return Reflect.apply(realQuery, this, args);
    });
    const lock = new HouseholdNotifyLock(appDatabaseUrl, appName);
    try {
      // The first connect fails after connecting; the next poll reconnects and gets the lock.
      await lock.run(F.householdId, () => Promise.resolve());
      await pause(300);

      expect(await sessionsNamed(appName)).toBe(1);
    } finally {
      failing.mockRestore();
      await lock.close();
    }
  });

  it('ACC-001 post5c F5: the real evaluation on a pool of one holds no pooled connection for its row lock and finishes', async () => {
    await mapTo(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent, controlMap);
    const repo = new DrizzleNotificationRepository(
      drizzle(appPool, { schema }),
      getHouseholdLock(),
    );
    const realEvaluator = buildEvaluator(repo, new OverBudgetDetectorUseCase(realEnqueue));

    const outcome = await withTimeout(
      asHousehold(() => realEvaluator.evaluateHousehold({ householdId: F.householdId })),
      LOCK_TIMEOUT_MS,
    );

    expect(outcome).toBe(true);
    expect((await outboxKinds()).length).toBeGreaterThan(0);
  });

  async function killShareConnection(): Promise<void> {
    await fixtures.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1`,
      ['power-budget-household-lock-share'],
    );
    for (
      let i = 0;
      i < 100 && (await sessionsNamed('power-budget-household-lock-share')) > 0;
      i++
    ) {
      await pause(20);
    }
  }

  async function evaluateWithShareKilledBeforeToggle(
    repo: DrizzleNotificationRepository,
  ): Promise<string[]> {
    await mapTo(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent, controlMap);
    const racing = buildRacingEvaluator(repo);
    const killOnce = vi.fn(async () => {
      afterActualsRead = async () => undefined;
      await killShareConnection();
      await asHousehold(() =>
        setAccountPersonal.execute({
          userId: F.ann,
          householdId: F.householdId,
          accountId: F.accountId,
          isPersonal: true,
        }),
      );
    });
    afterActualsRead = killOnce;
    await asHousehold(() =>
      racing.evaluatePlan({ planId: F.novHousehold, householdId: F.householdId }),
    );
    expect(killOnce).toHaveBeenCalledTimes(1);

    return outboxKinds();
  }

  it('ACC-001 post5c F1: the row-lock connection dies after the amounts were read, the toggle commits, and no stale amount is queued', async () => {
    const repo = new DrizzleNotificationRepository(getDb(), getHouseholdLock());

    expect(await evaluateWithShareKilledBeforeToggle(repo)).toEqual([]);
  });

  it('ACC-001 post5c F1, positive control: without the assertHeld probe and the discard the stale amount stays queued', async () => {
    const repo = new UnprobedNotificationRepository(getDb(), getHouseholdLock());

    expect((await evaluateWithShareKilledBeforeToggle(repo)).length).toBeGreaterThan(0);
  });

  it('ACC-001 post5d F1: the row-lock connection dies at the final probe, after the rows were queued, and this attempt discards them', async () => {
    const repo = new DrizzleNotificationRepository(getDb(), getHouseholdLock());
    const runs = vi.fn();

    await repo.withHouseholdShare(
      { householdId: F.householdId, planId: F.novHousehold },
      async () => {
        runs();
        if (runs.mock.calls.length > 1) {
          return;
        }
        await queueOverBudget(`${F.novHousehold}:x`);
        await killShareConnection();
      },
    );

    expect(runs).toHaveBeenCalledTimes(2);
    expect(await outboxKinds()).toEqual([]);
  });

  async function queueOverBudget(dedupeKey: string): Promise<void> {
    await outbox.enqueue({
      recipientUserId: F.ann,
      householdId: F.householdId,
      kind: 'over_budget',
      dedupeKey,
      payload: {},
    });
  }

  async function pendingKeys(): Promise<string[]> {
    const { rows } = await fixtures.query<{ dedupe_key: string }>(
      `SELECT dedupe_key FROM notifications_outbox WHERE sent_at IS NULL AND failed_at IS NULL ORDER BY dedupe_key`,
    );

    return rows.map((row) => row.dedupe_key);
  }

  it('ACC-001 post5e F1: the share COMMIT rejects after the rows were queued, and no stale row stays queued', async () => {
    const repo = new DrizzleNotificationRepository(getDb(), getHouseholdLock());
    const realQuery = pg.Client.prototype.query;
    let commitsFailed = 0;
    const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
      this: pg.Client,
      ...args: Parameters<typeof realQuery>
    ) {
      const isShare = this.connectionParameters.application_name?.endsWith('-share') === true;
      if (isShare && args[0] === 'COMMIT' && commitsFailed === 0) {
        commitsFailed += 1;

        return Promise.reject(new Error('commit rejected'));
      }

      return Reflect.apply(realQuery, this, args);
    });
    const runs = vi.fn();
    try {
      await repo.withHouseholdShare(
        { householdId: F.householdId, planId: F.novHousehold },
        async () => {
          runs();
          if (runs.mock.calls.length === 1) {
            await queueOverBudget(`${F.novHousehold}:commit`);
          }
        },
      );
    } finally {
      spy.mockRestore();
    }

    expect(commitsFailed).toBe(1);
    expect(runs).toHaveBeenCalledTimes(2);
    expect(await pendingKeys()).toEqual([]);
  });

  it('ACC-001 post5e F2: a lost attempt discards only its own rows; a concurrent evaluation row of the same plan survives', async () => {
    const repo = new DrizzleNotificationRepository(getDb(), getHouseholdLock());
    const runs = vi.fn();

    await repo.withHouseholdShare(
      { householdId: F.householdId, planId: F.novHousehold },
      async () => {
        runs();
        if (runs.mock.calls.length > 1) {
          return;
        }
        await queueOverBudget(`${F.novHousehold}:mine`);
        // Another evaluation of the same plan (own attempt, own lock) queues a valid row meanwhile.
        await runCollectingRows(new Set(), () => queueOverBudget(`${F.novHousehold}:theirs`));
        await killShareConnection();
      },
    );

    expect(runs).toHaveBeenCalledTimes(2);
    expect(await pendingKeys()).toEqual([`${F.novHousehold}:theirs`]);
  });

  it('ACC-001 post5f F1: a failed share COMMIT with the row lock still live and a pool of one does not deadlock a concurrent toggle', async () => {
    const single = new pg.Pool({ connectionString: adminDatabaseUrl, max: 1 });
    const repo = new DrizzleNotificationRepository(drizzle(single, { schema }), getHouseholdLock());
    const toggle = buildToggle(
      new DrizzleAccountRepository(drizzle(single, { schema }), getHouseholdLock()),
    );
    const realQuery = pg.Client.prototype.query;
    let toggleDone: Promise<unknown> = Promise.resolve();
    let commitsFailed = 0;
    const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
      this: pg.Client,
      ...args: Parameters<typeof realQuery>
    ) {
      const isShare = this.connectionParameters.application_name?.endsWith('-share') === true;
      if (isShare && args[0] === 'COMMIT' && commitsFailed === 0) {
        commitsFailed += 1;

        return this.query('select 1').then(async () => {
          // The toggle takes the only pooled connection and waits for the live share lock.
          toggleDone = asHousehold(() =>
            toggle.execute({
              userId: F.ann,
              householdId: F.householdId,
              accountId: F.accountId,
              isPersonal: true,
            }),
          );
          await waitForLockWaiter();

          return Promise.reject(new Error('commit rejected'));
        });
      }

      return Reflect.apply(realQuery, this, args);
    });
    const runs = vi.fn();
    try {
      const outcome = await withTimeout(
        repo.withHouseholdShare(
          { householdId: F.householdId, planId: F.novHousehold },
          async () => {
            runs();
            if (runs.mock.calls.length === 1) {
              await queueOverBudget(`${F.novHousehold}:f1`);
            }
          },
        ),
        LOCK_TIMEOUT_MS,
      );
      expect(outcome).not.toBe('timeout');
      expect(await withTimeout(toggleDone, LOCK_TIMEOUT_MS)).not.toBe('timeout');
    } finally {
      spy.mockRestore();
      await fixtures.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
      );
      await single.end().catch(() => undefined);
    }

    expect(commitsFailed).toBe(1);
    expect(await pendingKeys()).toEqual([]);
  });

  async function waitForLockWaiter(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      const { rows } = await fixtures.query<{ n: string }>(
        `SELECT count(*) AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%households%'`,
      );
      if (Number(rows[0]?.n) > 0) {
        return;
      }
      await pause(20);
    }
    throw new Error('the toggle never started waiting for the share lock');
  }

  it('ACC-001 post5f F2: lock lost, toggle commits, the stale insert lands and is dispatched before any cleanup: nothing is sent', async () => {
    const repo = new DrizzleNotificationRepository(getDb(), getHouseholdLock());
    const runs = vi.fn();
    let sentDuringStale = -1;

    await repo.withHouseholdShare(
      { householdId: F.householdId, planId: F.novHousehold },
      async () => {
        runs();
        if (runs.mock.calls.length > 1) {
          return;
        }
        await killShareConnection();
        await asHousehold(() =>
          setAccountPersonal.execute({
            userId: F.ann,
            householdId: F.householdId,
            accountId: F.accountId,
            isPersonal: true,
          }),
        );
        await queueOverBudget(`${F.novHousehold}:stale`);
        sentDuringStale = (await dispatchPending()).length;
      },
    );

    expect(runs).toHaveBeenCalledTimes(2);
    expect(sentDuringStale).toBe(0);
    expect(email.sent).toEqual([]);
  });

  it('ACC-001 post5g F1: a dispatch claim and a concurrent personal toggle lock household then outbox, so Postgres never aborts one as a deadlock', async () => {
    const repo = new DrizzleNotificationRepository(getDb(), getHouseholdLock());
    await queueOverBudget(`${F.novHousehold}:g1`);
    await fixtures.query(
      `UPDATE notifications_outbox SET privacy_version = (SELECT privacy_version FROM households WHERE id = $1) WHERE dedupe_key = $2`,
      [F.householdId, `${F.novHousehold}:g1`],
    );
    const { rows } = await fixtures.query<{ id: string }>(
      `SELECT id FROM notifications_outbox WHERE dedupe_key = $1`,
      [`${F.novHousehold}:g1`],
    );
    const outboxId = rows[0]?.id ?? '';
    const realQuery = pg.Client.prototype.query;
    let toggleDone: Promise<unknown> = Promise.resolve();
    let held = false;
    const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
      this: pg.Client,
      ...args: Parameters<typeof realQuery>
    ) {
      const first: unknown = args[0];
      const text = queryText(first);
      const locksFirst =
        /for (update|share)/i.test(text) && /notifications_outbox|households/.test(text);
      if (held || !locksFirst) {
        return Reflect.apply(realQuery, this, args);
      }
      held = true;

      // The claim now holds its first lock. The toggle starts and blocks, then the claim goes on.
      return Promise.resolve(Reflect.apply(realQuery, this, args)).then(async (result) => {
        toggleDone = asHousehold(() =>
          setAccountPersonal.execute({
            userId: F.ann,
            householdId: F.householdId,
            accountId: F.accountId,
            isPersonal: true,
          }),
        ).catch((error: unknown) => error);
        await waitForToggleBlocked();

        return result;
      });
    });
    let claimed: unknown;
    let toggled: unknown;
    try {
      claimed = await Promise.race([
        repo.claimForDispatch(outboxId).catch((error: unknown) => error),
        pause(LOCK_TIMEOUT_MS).then(() => 'timeout'),
      ]);
      toggled = await Promise.race([toggleDone, pause(LOCK_TIMEOUT_MS).then(() => 'timeout')]);
    } finally {
      spy.mockRestore();
      await fixtures.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
      );
    }

    expect(held).toBe(true);
    expect(claimed).not.toBeInstanceOf(Error);
    expect(claimed).not.toBe('timeout');
    expect(toggled).not.toBeInstanceOf(Error);
    expect(toggled).not.toBe('timeout');
    expect(await pendingKeys()).toEqual([]);
    expect(await repo.claimForDispatch(outboxId)).toBeNull();
  });

  function queryText(query: unknown): string {
    if (typeof query === 'string') {
      return query;
    }
    if (typeof query === 'object' && query !== null && 'text' in query) {
      return typeof query.text === 'string' ? query.text : '';
    }

    return '';
  }

  async function waitForToggleBlocked(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      const { rows } = await fixtures.query<{ n: string }>(
        `SELECT count(*) AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ~* '(update "households"|delete from "notifications_outbox")'`,
      );
      if (Number(rows[0]?.n) > 0) {
        return;
      }
      await pause(20);
    }
    throw new Error('the toggle never blocked on the claim');
  }

  it('ACC-001 post5d F3: close() during a pending row-share connect ends that client and returns only after it settled', async () => {
    const appName = `acc001-post5d-f3-${uuidv7()}`;
    const realConnect = pg.Client.prototype.connect;
    const slow = vi.spyOn(pg.Client.prototype, 'connect').mockImplementation(async function (
      this: pg.Client,
    ) {
      await Reflect.apply(realConnect, this, []);
      await pause(600);
    });
    const lock = new HouseholdNotifyLock(appDatabaseUrl, appName);
    try {
      const waiter = lock.shareRow(
        F.householdId,
        () => Promise.resolve(),
        () => Promise.resolve(),
      );
      const outcome = expect(waiter).rejects.toBeInstanceOf(HouseholdLockClosedError);
      await pause(200);
      await lock.close();

      expect(await sessionsNamed(`${appName}-share`)).toBe(0);
      await outcome;
    } finally {
      slow.mockRestore();
      await lock.close();
    }
  });

  it('ACC-001 pool of one: the real toggle, dispatch and evaluation run concurrently on pools of one, the toggle first, and no email goes out for the personal account', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    const job = await firstPendingJob();
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    const smallAdmin = ScopedPool.create({ connectionString: adminDatabaseUrl, max: 1 }, null);
    const smallRepo = new DrizzleNotificationRepository(drizzle(smallAdmin, { schema }), lock);
    const inLock = deferred();
    const release = deferred();
    class GatedToggleRepository extends DrizzleAccountRepository {
      protected override lockHousehold<T>(
        householdId: HouseholdId,
        work: (fence: LockFence | null) => Promise<T>,
      ): Promise<T> {
        return super.lockHousehold(householdId, async (fence) => {
          inLock.resolve();
          await release.promise;

          return work(fence);
        });
      }
    }
    const realEvaluator = buildEvaluator(smallRepo, new OverBudgetDetectorUseCase(realEnqueue));
    const toggle = buildToggle(new GatedToggleRepository(drizzle(appPool, { schema }), lock));
    const sent = new InMemoryEmailChannel();
    const sender = new DispatchNotificationProcessor(
      smallRepo,
      sent,
      new MjmlTemplateRenderer(TEMPLATE_DIR),
    );
    try {
      const toggling = asHousehold(() =>
        toggle.execute({
          userId: F.ann,
          householdId: F.householdId,
          accountId: F.accountId,
          isPersonal: true,
        }),
      );
      await inLock.promise;
      const dispatching = sender.process(job);
      const evaluating = asHousehold(() =>
        realEvaluator.evaluateHousehold({ householdId: F.householdId }),
      );
      await pause(300);
      release.resolve();

      const outcome = await withTimeout(
        Promise.all([toggling, dispatching, evaluating]),
        LOCK_TIMEOUT_MS,
      );

      expect(outcome).not.toBe('timeout');
      expect(sent.sent).toEqual([]);
      expect(await outboxKinds()).toEqual([]);
      const { rows } = await fixtures.query<{ is_personal: boolean }>(
        `SELECT is_personal FROM bank_accounts WHERE id = $1`,
        [F.accountId],
      );
      expect(rows[0]?.is_personal).toBe(true);
    } finally {
      release.resolve();
      await lock.close();
      await smallAdmin.end();
    }
  });

  it('ACC-001 lock dropped after rendering and before the send: nothing is sent', async () => {
    await bulkMapAs(await ingestRow('2026-11-03', 'q-1', 900), F.novHouseholdRent);
    const job = await firstPendingJob();
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    const sent = new InMemoryEmailChannel();
    const sender = new DispatchNotificationProcessor(
      new DrizzleNotificationRepository(getDb(), lock),
      sent,
      new LockDroppingRenderer(new MjmlTemplateRenderer(TEMPLATE_DIR), dropLockSessions),
    );
    try {
      await expect(sender.process(job)).rejects.toBeInstanceOf(HouseholdLockLostError);
      expect(sent.sent).toEqual([]);
    } finally {
      await lock.close();
    }
  });

  it('ACC-001 lock dropped before the toggle commits: the toggle rolls back, the account stays shared', async () => {
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    class DroppedToggleRepository extends DrizzleAccountRepository {
      protected override lockHousehold<T>(
        householdId: HouseholdId,
        work: (fence: LockFence | null) => Promise<T>,
      ): Promise<T> {
        return super.lockHousehold(householdId, async (fence) => {
          await dropLockSessions();

          return work(fence);
        });
      }
    }
    try {
      await expect(
        asHousehold(() =>
          buildToggle(new DroppedToggleRepository(drizzle(appPool, { schema }), lock)).execute({
            userId: F.ann,
            householdId: F.householdId,
            accountId: F.accountId,
            isPersonal: true,
          }),
        ),
      ).rejects.toBeInstanceOf(HouseholdLockLostError);

      const { rows } = await fixtures.query<{ is_personal: boolean }>(
        `SELECT is_personal FROM bank_accounts WHERE id = $1`,
        [F.accountId],
      );
      expect(rows[0]?.is_personal).toBe(false);
    } finally {
      await lock.close();
    }
  });

  it('ACC-001 lock: close() rejects a polling and a queued waiter, leaves no timer, and later calls fail at once', async () => {
    const holder = new HouseholdNotifyLock(appDatabaseUrl);
    const waiter = new HouseholdNotifyLock(appDatabaseUrl);
    const taken = deferred();
    const leave = deferred();
    const holding = holder.run(F.householdId, async () => {
      taken.resolve();
      await leave.promise;
    });
    try {
      await taken.promise;
      const pollTimers = vi.spyOn(globalThis, 'setTimeout');
      const polling = waiter.run(F.householdId, () => Promise.resolve());
      const queued = waiter.run(F.householdId, () => Promise.resolve());
      const rejections = Promise.allSettled([polling, queued]);
      await pause(200);
      await waiter.close();

      const settled = await withTimeout(rejections, 2000);
      expect(settled).not.toBe('timeout');
      expect(settled).toEqual([
        { status: 'rejected', reason: expect.any(HouseholdLockClosedError) },
        { status: 'rejected', reason: expect.any(HouseholdLockClosedError) },
      ]);
      await expect(waiter.run(F.householdId, () => Promise.resolve())).rejects.toBeInstanceOf(
        HouseholdLockClosedError,
      );
      // No poll timer is left: after close() nothing schedules another 25 ms poll.
      const polls = (): number => pollTimers.mock.calls.filter(([, ms]) => ms === 25).length;
      const before = polls();
      await pause(200);
      expect(polls()).toBe(before);
    } finally {
      vi.restoreAllMocks();
      leave.resolve();
      await holding;
      await holder.close();
      await waiter.close();
    }
  });

  it('ACC-001 pool of one: two households all finish, each serialized on its own', async () => {
    const result = await lockedWorkOnPoolOfOne([F.householdId, HouseholdId.of(uuidv7())]);

    expect(result.outcome).toBe('done');
    expect(result.peaks).toEqual([1, 1]);
  });

  it('ACC-001 pool, positive control: a lock held on a pool connection while the work needs another one hangs a pool of one', async () => {
    const pool = ScopedPool.create({ connectionString: appDatabaseUrl, max: 1 }, null);
    const held = await pool.connect();
    try {
      // The old design: the lock transaction owns the only pooled connection, the work waits for one.
      expect(await withTimeout(pool.query('select 1'), 500)).toBe('timeout');
    } finally {
      held.release();
      await pool.end();
    }
  });

  it('ACC-001 lock: it is released when the work throws', async () => {
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    try {
      await expect(
        lock.run(F.householdId, () => Promise.reject(new Error('boom'))),
      ).rejects.toThrow('boom');

      expect(
        await withTimeout(
          lock.run(F.householdId, () => Promise.resolve('again')),
          3000,
        ),
      ).toBe('again');
    } finally {
      await lock.close();
    }
  });

  it('ACC-001 lock: two lock clients (two processes) exclude each other per household', async () => {
    const first = new HouseholdNotifyLock(appDatabaseUrl);
    const second = new HouseholdNotifyLock(appDatabaseUrl);
    try {
      const taken = deferred();
      const leave = deferred();
      const holding = first.run(F.householdId, async () => {
        taken.resolve();
        await leave.promise;
      });
      await taken.promise;
      let secondEntered = false;
      const waiting = second.run(F.householdId, () => {
        secondEntered = true;

        return Promise.resolve();
      });
      const other = await withTimeout(
        second.run(HouseholdId.of(uuidv7()), () => Promise.resolve('free')),
        3000,
      );
      await pause(300);

      expect(other).toBe('free');
      expect(secondEntered).toBe(false);

      leave.resolve();
      await holding;
      await waiting;
      expect(secondEntered).toBe(true);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it('ACC-001 lock: a dropped lock connection fails the work with HouseholdLockLostError', async () => {
    const lock = new HouseholdNotifyLock(appDatabaseUrl);
    try {
      const outcome = lock.run(F.householdId, async (assertHeld) => {
        await fixtures.query(
          `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND granted`,
        );
        await pause(300);
        assertHeld();
      });

      await expect(outcome).rejects.toBeInstanceOf(HouseholdLockLostError);
    } finally {
      await lock.close();
    }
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
