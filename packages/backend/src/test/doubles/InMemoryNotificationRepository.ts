import { NotificationEventId } from '@power-budget/core';
import type { UserId } from '@power-budget/core';
import {
  SECRET_PAYLOAD_KEYS,
  type ExpiringConnectionRow,
  type HouseholdMemberRow,
  type NewAddressNotification,
  type NewNotificationOutbox,
  type NotificationOutboxRow,
} from '../../domain/notifications/entities.js';
import type { NotificationFailureReason } from '../../domain/notifications/email-failure.js';
import type {
  ClaimedRecipient,
  NotificationClaim,
  NotificationOutbox,
  NotificationRepository,
} from '../../domain/notifications/ports.js';

import type { IdGenerator } from '../../domain/shared/ports.js';
import { SequentialIdGenerator } from './SequentialIdGenerator.js';
// Internal mutable representation of an outbox row.
interface StoredNotification {
  id: NotificationEventId;
  householdId: NotificationOutboxRow['householdId'];
  recipientUserId: NotificationOutboxRow['recipientUserId'];
  recipientEmail: string | null;
  recipientLocale: string | null;
  kind: NotificationOutboxRow['kind'];
  dedupeKey: string;
  payload: Record<string, unknown>;
  createdAt: Date;
  sentAt: Date | null;
  failedAt: Date | null;
  failureReason: NotificationFailureReason | null;
  attempts: number;
}

type UserRecord = {
  email: string;
  displayName: string;
  locale: string;
  emailBouncing: boolean;
};

class InMemoryNotificationClaim implements NotificationClaim {
  constructor(
    private readonly row: StoredNotification,
    readonly notification: NotificationOutboxRow,
    readonly recipient: ClaimedRecipient | null,
  ) {}

  async markSent(): Promise<void> {
    this.row.sentAt = new Date();
    this.row.failureReason = null;
    this.scrubSecrets();
  }

  async markFailed(reason: NotificationFailureReason): Promise<void> {
    this.row.failedAt = new Date();
    this.row.failureReason = reason;
    this.scrubSecrets();
  }

  private scrubSecrets(): void {
    for (const key of SECRET_PAYLOAD_KEYS) {
      delete this.row.payload[key];
    }
  }
}

export class InMemoryNotificationRepository implements NotificationRepository, NotificationOutbox {
  private readonly _outbox: StoredNotification[] = [];
  private readonly users = new Map<string, UserRecord>();

  constructor(private readonly ids: IdGenerator = new SequentialIdGenerator()) {}

  /** Expose stored notifications as the read-only domain type. */
  get outbox(): NotificationOutboxRow[] {
    return this._outbox;
  }

  addUser(
    userId: string,
    data: { email: string; displayName: string; locale: string; emailBouncing?: boolean },
  ): void {
    this.users.set(userId, { emailBouncing: false, ...data });
  }

  async enqueue(notification: NewNotificationOutbox): Promise<void> {
    if (this._outbox.some((n) => this.isSameDedupe(n, notification))) {
      return;
    }
    this._outbox.push({
      ...notification,
      id: NotificationEventId.of(this.ids.next()),
      payload: { ...notification.payload },
      householdId: notification.householdId ?? null,
      recipientEmail: null,
      recipientLocale: null,
      createdAt: new Date(),
      sentAt: null,
      failedAt: null,
      failureReason: null,
      attempts: 0,
    });
  }

  /** No planned items live in this double: the amount is always the current one. */
  async enqueueForEpisode(notification: NewNotificationOutbox): Promise<boolean> {
    await this.enqueue(notification);

    return true;
  }

  async enqueueToAddress(notification: NewAddressNotification): Promise<void> {
    this.seedAddressRow({
      id: NotificationEventId.of(this.ids.next()),
      householdId: notification.householdId,
      kind: notification.kind,
      dedupeKey: notification.dedupeKey,
      payload: notification.payload,
      email: notification.email.toLowerCase(),
      locale: notification.locale,
    });
  }

  /** An address-only row, as DrizzleNotificationOutbox.enqueueToAddress writes it. */
  seedAddressRow(
    notification: Omit<NewNotificationOutbox, 'recipientUserId'> & {
      id: NotificationEventId;
      email: string | null;
      locale: string | null;
    },
  ): void {
    this._outbox.push({
      id: notification.id,
      householdId: notification.householdId ?? null,
      recipientUserId: null,
      recipientEmail: notification.email,
      recipientLocale: notification.locale,
      kind: notification.kind,
      dedupeKey: notification.dedupeKey,
      payload: { ...notification.payload },
      createdAt: new Date(),
      sentAt: null,
      failedAt: null,
      failureReason: null,
      attempts: 0,
    });
  }

  async findById(id: NotificationEventId): Promise<NotificationOutboxRow | null> {
    const row = this._outbox.find((n) => n.id === id);

    return row === undefined ? null : { ...row, payload: { ...row.payload } };
  }

  async withHouseholdLock<T>(
    _householdId: unknown,
    work: (assertHeld: () => void) => Promise<T>,
  ): Promise<T> {
    return work(() => undefined);
  }

  async withHouseholdShare<T>(
    _scope: unknown,
    work: (assertHeld: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    return work(() => Promise.resolve());
  }

  async isStillQueued(_householdId: unknown, id: NotificationEventId): Promise<boolean> {
    const row = this._outbox.find((n) => n.id === id);

    return row !== undefined && this.isPending(row);
  }

  async findPendingBatch(limit: number): Promise<NotificationOutboxRow[]> {
    return this._outbox.filter((n) => this.isPending(n)).slice(0, limit);
  }

  async claimForDispatch(id: NotificationEventId): Promise<NotificationClaim | null> {
    const row = this._outbox.find((n) => n.id === id);
    if (row === undefined || !this.isPending(row)) {
      return null;
    }
    row.attempts += 1;
    const user = row.recipientUserId === null ? undefined : this.users.get(row.recipientUserId);
    const recipient =
      user === undefined
        ? null
        : { email: user.email, locale: user.locale, emailBouncing: user.emailBouncing };

    return new InMemoryNotificationClaim(row, { ...row, payload: { ...row.payload } }, recipient);
  }

  async listAllHouseholdMembers(): Promise<HouseholdMemberRow[]> {
    return [];
  }

  async listMembersOfHousehold(): Promise<HouseholdMemberRow[]> {
    return [];
  }

  async findExpiringConnections(): Promise<ExpiringConnectionRow[]> {
    return [];
  }

  async setEmailBouncing(email: string): Promise<void> {
    for (const user of this.users.values()) {
      if (user.email === email) {
        user.emailBouncing = true;
      }
    }
  }

  async findUserById(userId: UserId): Promise<{
    email: string;
    displayName: string;
    locale: string;
    emailBouncing: boolean;
  } | null> {
    return this.users.get(userId) ?? null;
  }

  private isPending(row: StoredNotification): boolean {
    return row.sentAt === null && row.failedAt === null;
  }

  private isSameDedupe(row: StoredNotification, candidate: NewNotificationOutbox): boolean {
    return (
      row.recipientUserId === candidate.recipientUserId &&
      row.kind === candidate.kind &&
      row.dedupeKey === candidate.dedupeKey
    );
  }
}
