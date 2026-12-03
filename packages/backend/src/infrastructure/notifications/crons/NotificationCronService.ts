import type { NotificationEventId } from '@power-budget/core';
import { Injectable, Inject, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  DEFAULT_DIGEST_TIME_ZONE,
  RunWeeklyDigestUseCase,
} from '../../../application/notifications/use-cases/RunWeeklyDigestUseCase.js';
import { RunReconnectRemindersUseCase } from '../../../application/notifications/use-cases/RunReconnectRemindersUseCase.js';
import { DetectMissedSyncsUseCase } from '../../../application/notifications/use-cases/DetectMissedSyncsUseCase.js';
import { RetryPendingOverBudgetEvaluationsUseCase } from '../../../application/notifications/use-cases/RetryPendingOverBudgetEvaluationsUseCase.js';
import type {
  NotificationDispatchQueue,
  NotificationRepository,
} from '../../../domain/notifications/ports.js';
import { DrizzleNotificationRepository } from '../DrizzleNotificationRepository.js';
import { BullMQNotificationDispatchQueue } from '../BullMQNotificationDispatchQueue.js';

@Injectable()
export class NotificationCronService {
  private readonly logger = new Logger(NotificationCronService.name);

  constructor(
    @Inject(RunWeeklyDigestUseCase)
    private readonly weeklyDigestUseCase: RunWeeklyDigestUseCase,
    @Inject(RunReconnectRemindersUseCase)
    private readonly reconnectRemindersUseCase: RunReconnectRemindersUseCase,
    @Inject(RetryPendingOverBudgetEvaluationsUseCase)
    private readonly retryOverBudget: RetryPendingOverBudgetEvaluationsUseCase,
    @Inject(DrizzleNotificationRepository)
    private readonly notificationRepo: NotificationRepository,
    @Inject(BullMQNotificationDispatchQueue)
    private readonly dispatchQueue: NotificationDispatchQueue,
    @Inject(DetectMissedSyncsUseCase)
    private readonly detectMissedSyncs: DetectMissedSyncsUseCase,
  ) {}

  /** Monday 08:00 Europe/Warsaw (not server time) — enqueue weekly digest for all household members */
  @Cron('0 8 * * 1', { name: 'weekly-digest', timeZone: DEFAULT_DIGEST_TIME_ZONE })
  async runWeeklyDigest(): Promise<void> {
    const { skipped } = await this.weeklyDigestUseCase.execute(DEFAULT_DIGEST_TIME_ZONE);
    if (skipped.length > 0) {
      this.logger.warn(
        `weekly-digest skipped ${skipped.length} member(s): ` +
          skipped.map((member) => `${member.userId} (${member.reason})`).join('; '),
      );
    }
    await this.relayPendingToQueue();
  }

  /** Daily 09:00 Europe/Warsaw — check for expiring bank connections and enqueue reminders */
  @Cron('0 9 * * *', { name: 'reconnect-reminders', timeZone: DEFAULT_DIGEST_TIME_ZONE })
  async runReconnectReminders(): Promise<void> {
    await this.reconnectRemindersUseCase.execute();
    await this.relayPendingToQueue();
  }

  /**
   * 30 minutes after each 6-hourly sync slot (UTC) — alert on active connections without a
   * successful sync in the expected window (OPS-001), then relay the owner emails.
   */
  @Cron('30 */6 * * *', { name: 'missed-sync-check', timeZone: 'UTC' })
  async runMissedSyncCheck(): Promise<void> {
    await this.detectMissedSyncs.execute();
    await this.relayPendingToQueue();
  }

  /**
   * Every 5 minutes — schedule every pending outbox row (rows written without an
   * immediate schedule, or whose jobs ran out of BullMQ attempts).
   */
  @Cron('*/5 * * * *', { name: 'outbox-relay' })
  async relayOutbox(): Promise<void> {
    await this.relayPendingToQueue();
  }

  /**
   * Every 5 minutes — re-check the households whose saved over-budget thresholds were not
   * checked yet (the check right after the save failed), then relay what that queued.
   */
  @Cron('*/5 * * * *', { name: 'over-budget-retry' })
  async retryOverBudgetChecks(): Promise<void> {
    await this.retryOverBudget.execute();
    await this.relayPendingToQueue();
  }

  private async relayPendingToQueue(): Promise<void> {
    const pending = await this.notificationRepo.findPendingBatch(100);
    for (const notification of pending) {
      await this.scheduleOne(notification.id);
    }
  }

  /**
   * A failed schedule (Redis unreachable beyond the enqueue bound) must not skip the rest of
   * the batch; the row stays pending and the next 5-minute relay tick retries it.
   */
  private async scheduleOne(outboxId: NotificationEventId): Promise<void> {
    try {
      await this.dispatchQueue.schedule(outboxId);
    } catch (err) {
      this.logger.warn(
        `Outbox ${outboxId} not scheduled, left for the next relay: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
