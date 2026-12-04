import { NotificationEventId } from '@power-budget/core';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type {
  NewAddressNotification,
  NewNotificationOutbox,
} from '../../domain/notifications/entities.js';
import type {
  NotificationDispatchQueue,
  NotificationOutbox,
  OverBudgetEpisodeRef,
} from '../../domain/notifications/ports.js';
import type { Clock, IdGenerator } from '../../domain/shared/ports.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import { CLOCK, ID_GENERATOR } from '../system/SystemModule.js';
import { attemptPrivacyVersion, recordAttemptRows } from './AttemptRows.js';
import { BullMQNotificationDispatchQueue } from './BullMQNotificationDispatchQueue.js';
import * as schema from '../../../drizzle/schema.js';
import { errorKind } from '../observability/log-fields.js';

type OutboxWriter = Pick<NodePgDatabase<typeof schema>, 'select' | 'insert'>;

interface InsertedRow {
  readonly id: NotificationEventId;
}

@Injectable()
export class DrizzleNotificationOutbox implements NotificationOutbox {
  private readonly logger = new Logger(DrizzleNotificationOutbox.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>,
    @Inject(BullMQNotificationDispatchQueue)
    private readonly dispatchQueue: NotificationDispatchQueue,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async enqueue(notification: NewNotificationOutbox): Promise<void> {
    await this.scheduleInserted(await this.insert(this.db, notification));
  }

  async enqueueForEpisode(
    notification: NewNotificationOutbox,
    current: OverBudgetEpisodeRef,
  ): Promise<boolean> {
    const inserted = await this.db.transaction((tx) =>
      this.insertWhileCurrent(tx, notification, current),
    );
    if (inserted === null) {
      return false;
    }
    // Scheduled after the commit: the dispatcher must be able to read the row.
    await this.scheduleInserted(inserted);

    return true;
  }

  async enqueueToAddress(notification: NewAddressNotification): Promise<void> {
    const inserted = await this.db
      .insert(schema.notificationsOutbox)
      .values({
        id: NotificationEventId.of(this.ids.next()),
        householdId: notification.householdId,
        recipientUserId: null,
        recipientEmail: notification.email.toLowerCase(),
        recipientLocale: notification.locale,
        kind: notification.kind,
        dedupeKey: notification.dedupeKey,
        payload: notification.payload,
        createdAt: this.clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: schema.notificationsOutbox.id });

    await this.scheduleInserted(inserted);
  }

  /**
   * The share lock is what orders this write against an edit of the planned amount
   * (`DrizzlePlannedItemRepository.update` locks the row FOR UPDATE before it bumps the
   * episode). An edit that came first makes the episode condition fail once this statement
   * gets the lock; an edit that comes second waits until this transaction has committed.
   */
  private async insertWhileCurrent(
    tx: OutboxWriter,
    notification: NewNotificationOutbox,
    current: OverBudgetEpisodeRef,
  ): Promise<InsertedRow[] | null> {
    const locked = await tx
      .select({ id: schema.plannedItems.id })
      .from(schema.plannedItems)
      .where(
        and(
          eq(schema.plannedItems.id, current.plannedItemId),
          eq(schema.plannedItems.householdId, current.householdId),
          eq(schema.plannedItems.overBudgetEpisode, current.episode),
        ),
      )
      .for('share');
    if (locked.length === 0) {
      return null;
    }

    return this.insert(tx, notification);
  }

  private async insert(
    db: OutboxWriter,
    notification: NewNotificationOutbox,
  ): Promise<InsertedRow[]> {
    const inserted = await this.insertRow(db, notification);
    // Recorded at once, before the surrounding transaction commits: a lost lock discards these ids.
    recordAttemptRows(inserted);

    return inserted;
  }

  private insertRow(db: OutboxWriter, notification: NewNotificationOutbox): Promise<InsertedRow[]> {
    return db
      .insert(schema.notificationsOutbox)
      .values({
        id: NotificationEventId.of(this.ids.next()),
        householdId: notification.householdId ?? null,
        recipientUserId: notification.recipientUserId,
        kind: notification.kind,
        dedupeKey: notification.dedupeKey,
        payload: notification.payload,
        createdAt: this.clock.now(),
        privacyVersion: attemptPrivacyVersion(),
      })
      .onConflictDoNothing()
      .returning({ id: schema.notificationsOutbox.id });
  }

  private async scheduleInserted(inserted: readonly { id: NotificationEventId }[]): Promise<void> {
    for (const row of inserted) {
      await this.scheduleNow(row.id);
    }
  }

  /**
   * Notifications should not wait for the 5-minute relay cron. The row is
   * already committed, so a Redis failure here only delays the delivery until
   * the relay picks the row up.
   */
  private async scheduleNow(outboxId: NotificationEventId): Promise<void> {
    try {
      await this.dispatchQueue.schedule(outboxId);
    } catch (err) {
      this.logger.warn({ event: 'outbox_dispatch_deferred', outboxId, errType: errorKind(err) });
    }
  }
}
