import { Logger } from '@nestjs/common';
import { HouseholdId, NotificationEventId, UserId } from '@power-budget/core';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { createMock } from '@golevelup/ts-vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PurgeDeletedHouseholdsUseCase } from '../../../application/auth/use-cases/PurgeDeletedHouseholdsUseCase.js';
import type { IngestDailyFxRatesUseCase } from '../../../application/fx/use-cases/IngestDailyFxRatesUseCase.js';
import type { RunWeeklyDigestUseCase } from '../../../application/notifications/use-cases/RunWeeklyDigestUseCase.js';
import type { RunReconnectRemindersUseCase } from '../../../application/notifications/use-cases/RunReconnectRemindersUseCase.js';
import type { RetryPendingOverBudgetEvaluationsUseCase } from '../../../application/notifications/use-cases/RetryPendingOverBudgetEvaluationsUseCase.js';
import type {
  NotificationDispatchQueue,
  NotificationRepository,
} from '../../../domain/notifications/ports.js';
import type { NotificationOutboxRow } from '../../../domain/notifications/entities.js';
import { HouseholdPurgeCronService } from '../../auth/crons/HouseholdPurgeCronService.js';
import { FxCronService } from '../../fx/crons/FxCronService.js';
import { NotificationCronService } from '../../notifications/crons/NotificationCronService.js';
import { DrizzleNotificationOutbox } from '../../notifications/DrizzleNotificationOutbox.js';
import * as schema from '../../../../drizzle/schema.js';
import { RedisOpsMetrics } from '../RedisOpsMetrics.js';

const SECRET = 'Coffee at Dr Smith 12.50';
const HOUSEHOLD_ID = HouseholdId.of('01900000-8480-7e59-8da3-b6f79934c1c9');
const USER_ID = UserId.of('01900000-0be0-7d09-88f5-537d3c8c6168');
const OUTBOX_ID = NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db');

/** Every Logger call of a test must name error types, never the message text of an error. */
describe('error text never reaches a log message (OPS-001 F1)', () => {
  const warn = vi.spyOn(Logger.prototype, 'warn');
  const error = vi.spyOn(Logger.prototype, 'error');
  const log = vi.spyOn(Logger.prototype, 'log');

  beforeEach(() => {
    warn.mockReset().mockImplementation(() => undefined);
    error.mockReset().mockImplementation(() => undefined);
    log.mockReset().mockImplementation(() => undefined);
  });

  it('RedisOpsMetrics logs a failed counter write by type', async () => {
    const redis = {
      hincrby: vi.fn().mockRejectedValue(new TypeError(SECRET)),
      hgetall: vi.fn(),
    };

    new RedisOpsMetrics(redis).emailSend('ok');
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());

    expect(warn).toHaveBeenCalledExactlyOnceWith({
      event: 'ops_counter_not_written',
      errType: 'TypeError',
    });
  });

  it('HouseholdPurgeCronService logs a failed purge by type and passes no error object', async () => {
    const useCase = createMock<PurgeDeletedHouseholdsUseCase>();
    useCase.execute.mockResolvedValue({
      purged: [],
      failed: [{ householdId: HOUSEHOLD_ID, error: new RangeError(SECRET) }],
    });

    await new HouseholdPurgeCronService(useCase).runPurge();

    expect(error).toHaveBeenCalledExactlyOnceWith({
      event: 'household_purge_failed',
      householdId: HOUSEHOLD_ID,
      errType: 'RangeError',
    });
  });

  it('FxCronService logs a failed ingest by type, without stack or message', async () => {
    const ingest = createMock<IngestDailyFxRatesUseCase>();
    ingest.execute.mockRejectedValue(new TypeError(SECRET));

    await new FxCronService(ingest).runDailyIngest(new Date('2026-10-20T15:00:00.000Z'));

    expect(error.mock.calls).toEqual(
      ['2026-10-17', '2026-10-18', '2026-10-19', '2026-10-20'].map((date) => [
        { event: 'fx_ingest_failed', date, errType: 'TypeError' },
      ]),
    );
  });

  describe('NotificationCronService', () => {
    function makeService(
      skipped: { userId: UserId; reason: string }[],
      scheduleFails: boolean,
    ): NotificationCronService {
      const digest = createMock<RunWeeklyDigestUseCase>();
      digest.execute.mockResolvedValue({ skipped });
      const repo = createMock<NotificationRepository>();
      repo.findPendingBatch.mockResolvedValue([
        createMock<NotificationOutboxRow>({ id: OUTBOX_ID }),
      ]);
      const queue = createMock<NotificationDispatchQueue>();
      if (scheduleFails) {
        queue.schedule.mockRejectedValue(new TypeError(SECRET));
      }

      return new NotificationCronService(
        digest,
        createMock<RunReconnectRemindersUseCase>(),
        createMock<RetryPendingOverBudgetEvaluationsUseCase>(),
        repo,
        queue,
      );
    }

    it('logs a failed relay schedule by type', async () => {
      await makeService([], true).relayOutbox();

      expect(warn).toHaveBeenCalledExactlyOnceWith({
        event: 'outbox_not_scheduled',
        outboxId: OUTBOX_ID,
        errType: 'TypeError',
      });
    });

    it('logs the skipped digest members with the type the use case recorded', async () => {
      await makeService([{ userId: USER_ID, reason: 'TypeError' }], false).runWeeklyDigest();

      expect(warn).toHaveBeenCalledExactlyOnceWith({
        event: 'weekly_digest_skipped',
        count: 1,
      });
    });
  });

  it('DrizzleNotificationOutbox logs a failed immediate dispatch by type', async () => {
    const insert = {
      values: () => ({
        onConflictDoNothing: () => ({ returning: () => Promise.resolve([{ id: OUTBOX_ID }]) }),
      }),
    };
    const queue = createMock<NotificationDispatchQueue>();
    queue.schedule.mockRejectedValue(new TypeError(SECRET));
    const outbox = new DrizzleNotificationOutbox(
      createMock<NodePgDatabase<typeof schema>>({ insert: vi.fn(() => insert) }),
      queue,
      { next: () => '01900000-5b16-7bff-801e-7f18bc3813b4' },
      { now: () => new Date('2026-10-20T00:00:00Z') },
    );

    await outbox.enqueueToAddress({
      householdId: HOUSEHOLD_ID,
      email: 'a@b.c',
      locale: 'en',
      kind: 'weekly_digest',
      dedupeKey: 'k',
      payload: {},
    });

    expect(warn).toHaveBeenCalledExactlyOnceWith({
      event: 'outbox_dispatch_deferred',
      outboxId: OUTBOX_ID,
      errType: 'TypeError',
    });
  });
});
