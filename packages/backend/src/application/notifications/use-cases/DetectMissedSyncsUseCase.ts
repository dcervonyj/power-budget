import type { Clock } from '../../../domain/shared/ports.js';
import type { NotificationRepository } from '../../../domain/notifications/ports.js';
import type {
  StaleConnectionRow,
  SyncMissedPayload,
} from '../../../domain/notifications/entities.js';
import type { AlertLog } from '../../../domain/observability/ports.js';
import type { EnqueueNotificationUseCase } from './EnqueueNotificationUseCase.js';

/**
 * An active connection is synced unattended 4 times a day (every 6 h). 24 h without one
 * success means every slot of a day failed or never ran (worker down, Redis lost its jobs,
 * the provider refusing), which is no longer a transient failure.
 */
export const MISSED_SYNC_WINDOW_HOURS = 24;
const HOUR_MS = 3_600_000;

/**
 * Missed-sync alert (OPS-001, audit F12). For every active connection without a successful
 * sync in the window, including one that never synced since it was created:
 * - an error-level `missed_sync` log event, on every check while it lasts (the operator signal);
 * - one email to the connection's owner per UTC day (the outbox dedupe key carries the day),
 *   skipped for a bouncing address.
 */
export class DetectMissedSyncsUseCase {
  constructor(
    private readonly notificationRepo: NotificationRepository,
    private readonly enqueueNotification: EnqueueNotificationUseCase,
    private readonly alerts: AlertLog,
    private readonly clock: Clock,
  ) {}

  /** Resolves the number of connections found stale. */
  async execute(): Promise<number> {
    const now = this.clock.now();
    const notSyncedSince = new Date(now.getTime() - MISSED_SYNC_WINDOW_HOURS * HOUR_MS);
    const stale = await this.notificationRepo.findStaleConnections(notSyncedSince);
    const day = now.toISOString().slice(0, 10);
    for (const connection of stale) {
      this.alerts.alert('missed_sync', {
        connectionId: connection.connectionId,
        householdId: connection.householdId,
        provider: connection.provider,
        lastSuccessAt: connection.lastSuccessAt?.toISOString() ?? null,
        windowHours: MISSED_SYNC_WINDOW_HOURS,
      });
      if (!connection.emailBouncing) {
        await this.notifyOwner(connection, day);
      }
    }

    return stale.length;
  }

  private async notifyOwner(connection: StaleConnectionRow, day: string): Promise<void> {
    const payload: SyncMissedPayload = {
      name: connection.displayName,
      connectionName: connection.bankId,
      windowHours: MISSED_SYNC_WINDOW_HOURS,
    };
    await this.enqueueNotification.execute({
      recipientUserId: connection.userId,
      householdId: connection.householdId,
      kind: 'sync_missed',
      dedupeKey: `${connection.connectionId}:missed-sync:${day}`,
      payload: { ...payload },
    });
  }
}
