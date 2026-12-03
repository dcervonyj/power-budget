import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { HouseholdId, PlanId, PlannedItemId, UserId } from '@power-budget/core';
import { EnqueueNotificationUseCase } from '../application/notifications/use-cases/EnqueueNotificationUseCase.js';
import { OverBudgetDetectorUseCase } from '../application/notifications/use-cases/OverBudgetDetectorUseCase.js';
import { InMemoryNotificationRepository } from '../test/doubles/InMemoryNotificationRepository.js';

const TEST_HOUSEHOLD_ID = HouseholdId.of('01900000-fe57-79ae-8f6f-1808e923dd10');
const TEST_USER_ID = UserId.of('01900000-ab18-798b-84f2-b4af38094bda');

describe('Notification E2E flow', () => {
  let repo: InMemoryNotificationRepository;
  let enqueueNotification: EnqueueNotificationUseCase;

  beforeEach(() => {
    repo = new InMemoryNotificationRepository();
    enqueueNotification = new EnqueueNotificationUseCase(repo);

    repo.addUser(TEST_USER_ID, {
      email: 'test@example.com',
      displayName: 'Test User',
      locale: 'en',
    });
  });

  describe('EnqueueNotificationUseCase', () => {
    it('enqueues an over_budget notification', async () => {
      await enqueueNotification.execute({
        recipientUserId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        kind: 'over_budget',
        dedupeKey: `${TEST_HOUSEHOLD_ID}:groceries:2024-01`,
        payload: {
          name: 'Test User',
          category: 'Groceries',
          amount: '950',
          planName: 'Monthly Budget',
          currency: 'PLN',
        },
      });

      expect(repo.outbox).toHaveLength(1);
      expect(repo.outbox[0]?.kind).toBe('over_budget');
      expect(repo.outbox[0]?.recipientUserId).toBe(TEST_USER_ID);
      expect(repo.outbox[0]?.householdId).toBe(TEST_HOUSEHOLD_ID);
    });

    it('enqueues a weekly_digest notification', async () => {
      await enqueueNotification.execute({
        recipientUserId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        kind: 'weekly_digest',
        dedupeKey: `${TEST_HOUSEHOLD_ID}:weekly:2024-W01`,
        payload: {
          name: 'Test User',
          planName: 'Monthly Budget',
          totalSpent: '4500',
          totalPlanned: '5000',
          currency: 'PLN',
          periodStart: '2024-01-01',
          periodEnd: '2024-01-07',
        },
      });

      expect(repo.outbox).toHaveLength(1);
      expect(repo.outbox[0]?.kind).toBe('weekly_digest');
    });

    it('deduplication: first enqueue stores the dedupeKey correctly', async () => {
      const input = {
        recipientUserId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        kind: 'over_budget' as const,
        dedupeKey: 'same-key',
        payload: {},
      };

      await enqueueNotification.execute(input);

      expect(repo.outbox).toHaveLength(1);
      expect(repo.outbox[0]?.dedupeKey).toBe('same-key');
    });

    it('notification starts with sentAt and failedAt as null', async () => {
      await enqueueNotification.execute({
        recipientUserId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        kind: 'over_budget',
        dedupeKey: 'initial-state-test',
        payload: {},
      });

      const notification = repo.outbox[0];
      expect(notification?.sentAt).toBeNull();
      expect(notification?.failedAt).toBeNull();
      expect(notification?.attempts).toBe(0);
    });
  });

  describe('OverBudgetDetectorUseCase', () => {
    const baseInput = {
      recipientUserId: TEST_USER_ID,
      householdId: TEST_HOUSEHOLD_ID,
      planId: PlanId.of('01900000-0000-7000-8000-0000000000a1'),
      plannedItemId: PlannedItemId.of('01900000-0000-7000-8000-0000000000b1'),
      episode: 0,
      categoryName: 'Food',
      planName: 'January Budget',
      actualAmountFormatted: '105.00',
      plannedAmountFormatted: '100.00',
      currency: 'PLN',
      recipientName: 'Test User',
    };

    it('enqueues an over_budget notification at 100 %', async () => {
      const detector = new OverBudgetDetectorUseCase(enqueueNotification);

      await detector.execute({ ...baseInput, threshold: 100 });

      expect(repo.outbox).toHaveLength(1);
      const notification = repo.outbox[0];
      expect(notification?.kind).toBe('over_budget');
      expect(notification?.householdId).toBe(TEST_HOUSEHOLD_ID);
      expect(notification?.recipientUserId).toBe(TEST_USER_ID);
      expect(notification?.dedupeKey).toBe(`${baseInput.planId}:${baseInput.plannedItemId}:100`);
      expect(notification?.payload).toEqual({
        category: 'Food',
        currency: 'PLN',
        name: 'Test User',
        planName: 'January Budget',
        amount: '105.00',
        planned: '100.00',
        percent: 100,
      });
    });

    it('enqueues an over_budget_warning notification at 80 % with its own dedupe key', async () => {
      const detector = new OverBudgetDetectorUseCase(enqueueNotification);

      await detector.execute({ ...baseInput, threshold: 80 });

      expect(repo.outbox[0]?.kind).toBe('over_budget_warning');
      expect(repo.outbox[0]?.dedupeKey).toBe(`${baseInput.planId}:${baseInput.plannedItemId}:80`);
    });

    it('REQ-003C: a changed planned amount gets its own dedupe key per episode', async () => {
      const detector = new OverBudgetDetectorUseCase(enqueueNotification);

      await detector.execute({ ...baseInput, threshold: 80, episode: 2 });

      expect(repo.outbox[0]?.dedupeKey).toBe(`${baseInput.planId}:${baseInput.plannedItemId}:80:2`);
    });

    it('REQ-003C: queues only while the item still has the episode the amounts were read at', async () => {
      const guarded = createMock<EnqueueNotificationUseCase>();
      const detector = new OverBudgetDetectorUseCase(guarded);

      await detector.execute({ ...baseInput, threshold: 80, episode: 2 });

      expect(guarded.execute).not.toHaveBeenCalled();
      expect(guarded.executeForEpisode).toHaveBeenCalledTimes(1);
      expect(guarded.executeForEpisode).toHaveBeenCalledWith(
        {
          recipientUserId: TEST_USER_ID,
          householdId: TEST_HOUSEHOLD_ID,
          kind: 'over_budget_warning',
          dedupeKey: `${baseInput.planId}:${baseInput.plannedItemId}:80:2`,
          payload: {
            category: 'Food',
            currency: 'PLN',
            name: 'Test User',
            planName: 'January Budget',
            amount: '105.00',
            planned: '100.00',
            percent: 80,
          },
        },
        { plannedItemId: baseInput.plannedItemId, householdId: TEST_HOUSEHOLD_ID, episode: 2 },
      );
    });
  });
});
