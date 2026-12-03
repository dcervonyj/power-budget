import { describe, it, expect } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { BankConnectionId, HouseholdId, UserId } from '@power-budget/core';
import type { NotificationRepository } from '../../../../domain/notifications/ports.js';
import type { StaleConnectionRow } from '../../../../domain/notifications/entities.js';
import type { AlertFieldValue, AlertLog } from '../../../../domain/observability/ports.js';
import { InMemoryNotificationRepository } from '../../../../test/doubles/InMemoryNotificationRepository.js';
import { EnqueueNotificationUseCase } from '../EnqueueNotificationUseCase.js';
import { DetectMissedSyncsUseCase } from '../DetectMissedSyncsUseCase.js';

const NOW = new Date('2026-12-03T06:30:00.000Z');
const ANN = UserId.of('01900000-0000-7000-8000-0000000000a1');
const HOUSEHOLD = HouseholdId.of('01900000-b56d-7643-8d0f-31b1680a84b6');
const SYNCED_ONCE = BankConnectionId.of('01900000-78db-7ecf-8203-561e43789f28');
const NEVER_SYNCED = BankConnectionId.of('01900000-78db-7ecf-8203-561e43789f29');

class RecordingAlertLog implements AlertLog {
  readonly alerts: [string, Readonly<Record<string, AlertFieldValue>>][] = [];

  alert(event: string, fields: Readonly<Record<string, AlertFieldValue>>): void {
    this.alerts.push([event, fields]);
  }
}

function staleRow(overrides: Partial<StaleConnectionRow>): StaleConnectionRow {
  return {
    connectionId: SYNCED_ONCE,
    householdId: HOUSEHOLD,
    userId: ANN,
    displayName: 'Ann',
    provider: 'enable_banking',
    bankId: 'PKO',
    lastSuccessAt: new Date('2026-12-01T00:00:00.000Z'),
    emailBouncing: false,
    ...overrides,
  };
}

function setup(stale: StaleConnectionRow[], now: () => Date = () => NOW) {
  const repo = createMock<NotificationRepository>();
  repo.findStaleConnections.mockResolvedValue(stale);
  const outbox = new InMemoryNotificationRepository();
  outbox.addUser(ANN, { email: 'ann@example.com', displayName: 'Ann', locale: 'pl' });
  const alerts = new RecordingAlertLog();
  const useCase = new DetectMissedSyncsUseCase(
    repo,
    new EnqueueNotificationUseCase(outbox),
    alerts,
    { now },
  );

  return { repo, outbox, alerts, useCase };
}

describe('DetectMissedSyncsUseCase', () => {
  it('asks for connections without a success in the last 24 hours', async () => {
    const { repo, useCase } = setup([]);

    const found = await useCase.execute();

    expect(found).toBe(0);
    expect(repo.findStaleConnections).toHaveBeenCalledWith(new Date('2026-12-02T06:30:00.000Z'));
  });

  it('raises nothing when every connection synced in the window', async () => {
    const { outbox, alerts, useCase } = setup([]);

    await useCase.execute();

    expect(alerts.alerts).toEqual([]);
    expect(await outbox.findPendingBatch(10)).toEqual([]);
  });

  it('alerts and emails the owner for a stale connection and one that never synced', async () => {
    const { outbox, alerts, useCase } = setup([
      staleRow({}),
      staleRow({ connectionId: NEVER_SYNCED, bankId: 'mBank', lastSuccessAt: null }),
    ]);

    const found = await useCase.execute();

    expect(found).toBe(2);
    expect(alerts.alerts).toEqual([
      [
        'missed_sync',
        {
          connectionId: SYNCED_ONCE,
          householdId: HOUSEHOLD,
          provider: 'enable_banking',
          lastSuccessAt: '2026-12-01T00:00:00.000Z',
          windowHours: 24,
        },
      ],
      [
        'missed_sync',
        {
          connectionId: NEVER_SYNCED,
          householdId: HOUSEHOLD,
          provider: 'enable_banking',
          lastSuccessAt: null,
          windowHours: 24,
        },
      ],
    ]);
    const queued = await outbox.findPendingBatch(10);
    expect(
      queued.map((row) => [row.recipientUserId, row.kind, row.dedupeKey, row.payload]),
    ).toEqual([
      [
        ANN,
        'sync_missed',
        `${SYNCED_ONCE}:missed-sync:2026-12-03`,
        { name: 'Ann', connectionName: 'PKO', windowHours: 24 },
      ],
      [
        ANN,
        'sync_missed',
        `${NEVER_SYNCED}:missed-sync:2026-12-03`,
        { name: 'Ann', connectionName: 'mBank', windowHours: 24 },
      ],
    ]);
  });

  it('emails once per UTC day while the alert log fires on every check', async () => {
    const clock = { at: NOW };
    const { outbox, alerts, useCase } = setup([staleRow({})], () => clock.at);

    await useCase.execute();
    clock.at = new Date('2026-12-03T18:30:00.000Z');
    await useCase.execute();
    clock.at = new Date('2026-12-04T00:30:00.000Z');
    await useCase.execute();

    expect(alerts.alerts).toHaveLength(3);
    expect((await outbox.findPendingBatch(10)).map((row) => row.dedupeKey)).toEqual([
      `${SYNCED_ONCE}:missed-sync:2026-12-03`,
      `${SYNCED_ONCE}:missed-sync:2026-12-04`,
    ]);
  });

  it('still alerts but sends no email to a bouncing address', async () => {
    const { outbox, alerts, useCase } = setup([staleRow({ emailBouncing: true })]);

    await useCase.execute();

    expect(alerts.alerts).toHaveLength(1);
    expect(await outbox.findPendingBatch(10)).toEqual([]);
  });
});
