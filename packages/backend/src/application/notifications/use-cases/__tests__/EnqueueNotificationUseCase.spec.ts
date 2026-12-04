import { describe, it, expect } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { HouseholdId, PlannedItemId, UserId } from '@power-budget/core';
import type { NotificationOutbox } from '../../../../domain/notifications/ports.js';
import { EnqueueNotificationUseCase } from '../EnqueueNotificationUseCase.js';
import { InMemoryNotificationRepository } from '../../../../test/doubles/InMemoryNotificationRepository.js';
import { SequentialIdGenerator } from '../../../../test/doubles/SequentialIdGenerator.js';

const USER = UserId.of('01900000-9dff-7fe4-8508-52c20c8876f6');
const HOUSEHOLD = HouseholdId.of('01900000-b56d-7643-8d0f-31b1680a84b6');

describe('EnqueueNotificationUseCase', () => {
  it('stamps each outbox row with the next id from the IdGenerator', async () => {
    const repo = new InMemoryNotificationRepository();
    const useCase = new EnqueueNotificationUseCase(repo);

    await useCase.execute({
      recipientUserId: USER,
      householdId: HOUSEHOLD,
      kind: 'over_budget',
      dedupeKey: 'a',
      payload: {},
    });
    await useCase.execute({
      recipientUserId: USER,
      kind: 'over_budget',
      dedupeKey: 'b',
      payload: {},
    });

    expect(repo.outbox.map((row) => row.id)).toEqual([
      SequentialIdGenerator.idAt(1),
      SequentialIdGenerator.idAt(2),
    ]);
  });

  it('REQ-003C: passes the amount episode to the outbox and returns whether the row was written', async () => {
    const outbox = createMock<NotificationOutbox>();
    outbox.enqueueForEpisode.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const useCase = new EnqueueNotificationUseCase(outbox);
    const current = {
      plannedItemId: PlannedItemId.of('01900000-0000-7000-8000-0000000000b1'),
      householdId: HOUSEHOLD,
      episode: 3,
    };
    const input = {
      recipientUserId: USER,
      householdId: HOUSEHOLD,
      kind: 'over_budget' as const,
      dedupeKey: 'a:b:100:3',
      payload: { planned: '100.00' },
    };

    expect(await useCase.executeForEpisode(input, current)).toBe(true);
    expect(await useCase.executeForEpisode(input, current)).toBe(false);

    expect(outbox.enqueueForEpisode).toHaveBeenCalledTimes(2);
    expect(outbox.enqueueForEpisode).toHaveBeenCalledWith(input, current);
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });
});
