import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { createMock } from '@golevelup/ts-vitest';
import type { Job } from 'bullmq';
import { NotificationEventId, UserId } from '@power-budget/core';
import type { TemplateRenderer } from '../../../../domain/notifications/ports.js';
import {
  MAX_DISPATCH_ATTEMPTS,
  type NotificationKind,
} from '../../../../domain/notifications/entities.js';
import { InMemoryNotificationRepository } from '../../../../test/doubles/InMemoryNotificationRepository.js';
import { InMemoryEmailChannel } from '../../../../test/doubles/InMemoryEmailChannel.js';
import type { DispatchNotificationJobPayload } from '../../BullMQNotificationDispatchQueue.js';
import {
  DispatchNotificationProcessor,
  SUBJECT_BY_KIND,
} from '../DispatchNotificationProcessor.js';
import { testUuid } from '../../../../test/doubles/testUuid.js';
import { RecordingOpsMetrics } from '../../../../test/doubles/RecordingOpsMetrics.js';

const ANN = UserId.of('01900000-0000-7000-8000-0000000000a1');
const BOB = UserId.of('01900000-0000-7000-8000-0000000000b1');

class KindRenderer implements TemplateRenderer {
  async render(kind: string, locale: string, variables: Record<string, string>): Promise<string> {
    return `<p>${kind}.${locale}:${JSON.stringify(variables)}</p>`;
  }
}

function jobFor(outboxId: NotificationEventId): Job<DispatchNotificationJobPayload> {
  return createMock<Job<DispatchNotificationJobPayload>>({ data: { outboxId } });
}

describe('DispatchNotificationProcessor', () => {
  let outbox: InMemoryNotificationRepository;
  let email: InMemoryEmailChannel;
  let processor: DispatchNotificationProcessor;

  beforeEach(async () => {
    const queuedIds = [
      NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db'),
      NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4'),
    ];
    outbox = new InMemoryNotificationRepository({ next: () => queuedIds.shift() ?? 'n-extra' });
    email = new InMemoryEmailChannel();
    processor = new DispatchNotificationProcessor(outbox, email, new KindRenderer());
    outbox.addUser(ANN, { email: 'ann@example.com', displayName: 'Ann', locale: 'pl' });
    outbox.addUser(BOB, { email: 'bob@example.com', displayName: 'Bob', locale: 'en' });
    await outbox.enqueue({
      recipientUserId: ANN,
      kind: 'over_budget',
      dedupeKey: 'k-1',
      payload: { name: 'Ann' },
    });
    await outbox.enqueue({
      recipientUserId: BOB,
      kind: 'magic_link',
      dedupeKey: 'k-2',
      payload: { link: 'https://app.example/auth/magic-link?token=abc' },
    });
  });

  it('sends the job own row, not the oldest pending one', async () => {
    await processor.process(jobFor(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4')));

    expect(email.sent).toEqual([
      {
        to: 'bob@example.com',
        subject: 'Your sign-in link — Power Budget',
        html: '<p>magic_link.en:{"link":"https://app.example/auth/magic-link?token=abc"}</p>',
        idempotencyKey: `notification-${testUuid('n-2')}`,
      },
    ]);
    expect(
      (await outbox.findById(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')))
        ?.sentAt,
    ).toBeNull();
    expect(
      (await outbox.findById(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4')))
        ?.sentAt,
    ).toBeInstanceOf(Date);
  });

  it('sends two pending rows once each', async () => {
    await Promise.all([
      processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db'))),
      processor.process(jobFor(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4'))),
    ]);
    await processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')));

    expect(email.calls.map((call) => call.idempotencyKey).sort()).toEqual(
      [`notification-${testUuid('n-1')}`, `notification-${testUuid('n-2')}`].sort(),
    );
  });

  it('scrubs the sign-in link from the payload once sent', async () => {
    await processor.process(jobFor(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4')));

    expect(
      (await outbox.findById(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4')))
        ?.payload,
    ).toEqual({});
  });

  it('sends an address-only invite in its stored locale and scrubs the link (CLN-006)', async () => {
    outbox.seedAddressRow({
      id: NotificationEventId.of('01900000-b506-7e80-8d33-5ecb613c3710'),
      kind: 'household_invite',
      dedupeKey: 'k-3',
      email: 'eve@example.com',
      locale: 'uk',
      payload: { link: 'https://app.example/invite/accept?token=xyz', inviterName: 'Ann' },
    });

    await processor.process(jobFor(NotificationEventId.of('01900000-b506-7e80-8d33-5ecb613c3710')));

    expect(email.sent).toEqual([
      {
        to: 'eve@example.com',
        subject: 'Запрошення до домогосподарства — Power Budget',
        html: '<p>household_invite.uk:{"link":"https://app.example/invite/accept?token=xyz","inviterName":"Ann"}</p>',
        idempotencyKey: `notification-${testUuid('n-3')}`,
      },
    ]);
    expect(
      (await outbox.findById(NotificationEventId.of('01900000-b506-7e80-8d33-5ecb613c3710')))
        ?.payload,
    ).toEqual({
      inviterName: 'Ann',
    });
  });

  it('defaults an address-only row without a locale to English', async () => {
    outbox.seedAddressRow({
      id: NotificationEventId.of('01900000-b771-7ba2-87cc-f77baa39ca50'),
      kind: 'household_invite',
      dedupeKey: 'k-4',
      email: 'eve@example.com',
      locale: null,
      payload: {},
    });

    await processor.process(jobFor(NotificationEventId.of('01900000-b771-7ba2-87cc-f77baa39ca50')));

    expect(email.sent[0]?.html).toBe('<p>household_invite.en:{}</p>');
  });

  it('drops a row that has neither a user nor an address', async () => {
    outbox.seedAddressRow({
      id: NotificationEventId.of('01900000-1c4c-74fa-805b-ac4cdc64c10e'),
      kind: 'household_invite',
      dedupeKey: 'k-5',
      email: null,
      locale: null,
      payload: {},
    });

    await processor.process(jobFor(NotificationEventId.of('01900000-1c4c-74fa-805b-ac4cdc64c10e')));

    expect(email.calls).toEqual([]);
    expect(
      (await outbox.findById(NotificationEventId.of('01900000-1c4c-74fa-805b-ac4cdc64c10e')))
        ?.failedAt,
    ).toBeInstanceOf(Date);
  });

  it('rethrows a send error so BullMQ retries, and keeps the row pending', async () => {
    email.failNext(1);

    await expect(
      processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db'))),
    ).rejects.toThrow('Email provider unavailable');

    const row = await outbox.findById(
      NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db'),
    );
    expect(row?.attempts).toBe(1);
    expect(row?.sentAt).toBeNull();
    expect(row?.failedAt).toBeNull();
  });

  it('a retry after a lost acknowledgement reuses the idempotency key (one delivery)', async () => {
    email.loseNextAcknowledgements(1);

    await expect(
      processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db'))),
    ).rejects.toThrow('ETIMEDOUT');
    await processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')));

    expect(email.calls.map((call) => call.idempotencyKey)).toEqual([
      `notification-${testUuid('n-1')}`,
      `notification-${testUuid('n-1')}`,
    ]);
    expect(email.sent).toHaveLength(1);
    expect(
      (await outbox.findById(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')))
        ?.attempts,
    ).toBe(2);
  });

  it(`marks the row failed after ${MAX_DISPATCH_ATTEMPTS} failed attempts and stops retrying`, async () => {
    email.failNext(MAX_DISPATCH_ATTEMPTS);

    for (let attempt = 1; attempt < MAX_DISPATCH_ATTEMPTS; attempt++) {
      await expect(
        processor.process(jobFor(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4'))),
      ).rejects.toThrow();
    }
    await expect(
      processor.process(jobFor(NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4'))),
    ).resolves.toBeUndefined();

    const row = await outbox.findById(
      NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4'),
    );
    expect(row?.failedAt).toBeInstanceOf(Date);
    expect(row?.attempts).toBe(MAX_DISPATCH_ATTEMPTS);
    expect(row?.payload).toEqual({});
    expect(email.sent).toEqual([]);
  });

  it('drops a row whose recipient bounces, without sending', async () => {
    await outbox.setEmailBouncing('ann@example.com');

    await processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')));

    expect(email.calls).toEqual([]);
    expect(
      (await outbox.findById(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')))
        ?.failedAt,
    ).toBeInstanceOf(Date);
  });

  describe('log lines carry codes, never free text', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('logs a dropped row with a reason code', async () => {
      const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      await outbox.setEmailBouncing('ann@example.com');

      await processor.process(
        jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')),
      );

      expect(warned).toHaveBeenCalledWith({
        event: 'notification_dropped',
        outboxId: '01900000-81f9-798c-8571-3fded10a77db',
        reason: 'email_bouncing',
      });
    });

    it('logs a permanently failed send by error type, not by its message', async () => {
      const errored = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      email.failNext(MAX_DISPATCH_ATTEMPTS);
      const id = NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4');
      for (let attempt = 1; attempt < MAX_DISPATCH_ATTEMPTS; attempt++) {
        await expect(processor.process(jobFor(id))).rejects.toThrow();
      }

      await processor.process(jobFor(id));

      expect(errored).toHaveBeenCalledWith({
        event: 'notification_failed',
        outboxId: id,
        attempt: MAX_DISPATCH_ATTEMPTS,
        reason: 'send_failed',
        errType: 'Error',
      });
    });
  });

  it('does nothing for a row that is already sent or unknown', async () => {
    await processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')));
    await processor.process(jobFor(NotificationEventId.of('01900000-81f9-798c-8571-3fded10a77db')));
    await processor.process(jobFor(NotificationEventId.of('01900000-5a01-73c4-8950-8291c6816ac3')));

    expect(email.calls).toHaveLength(1);
  });

  describe('subject by recipient locale', () => {
    const KIND_LIST: readonly NotificationKind[] = [
      'over_budget_warning',
      'over_budget',
      'weekly_digest',
      'reconnect_reminder',
      'magic_link',
      'household_invite',
    ];
    const KINDS = KIND_LIST.flatMap((kind) =>
      (['en', 'uk', 'ru', 'pl', 'de'] as const).map((locale) => [kind, locale] as const),
    );

    it.each(KINDS)(
      '%s mail to a %s recipient carries the matching subject',
      async (kind, locale) => {
        const queued = NotificationEventId.of('01900000-0000-7000-8000-0000000000c1');
        const repo = new InMemoryNotificationRepository({ next: () => queued });
        const channel = new InMemoryEmailChannel();
        repo.addUser(ANN, { email: 'ann@example.com', displayName: 'Ann', locale });
        await repo.enqueue({
          recipientUserId: ANN,
          kind: kind,
          dedupeKey: 'k-locale',
          payload: {},
        });

        await new DispatchNotificationProcessor(repo, channel, new KindRenderer()).process(
          jobFor(queued),
        );

        const subjects = SUBJECT_BY_KIND[kind];
        const expected = locale === 'de' ? subjects.en : subjects[locale];
        expect(channel.sent.map((mail) => mail.subject)).toEqual([expected]);
      },
    );
  });

  describe('counters (OPS-001)', () => {
    const BOB_ROW = NotificationEventId.of('01900000-5b16-7bff-801e-7f18bc3813b4');

    it('counts a delivered email as ok, and no retry on the first attempt', async () => {
      const metrics = new RecordingOpsMetrics();

      await new DispatchNotificationProcessor(outbox, email, new KindRenderer(), metrics).process(
        jobFor(BOB_ROW),
      );

      expect(email.sent).toHaveLength(1);
      expect(metrics.increments).toEqual(['email_sends.ok']);
    });

    it('counts a send the provider refused as failed', async () => {
      const metrics = new RecordingOpsMetrics();
      email.failNext(1);

      await new DispatchNotificationProcessor(outbox, email, new KindRenderer(), metrics)
        .process(jobFor(BOB_ROW))
        .catch(() => undefined);

      expect(email.sent).toEqual([]);
      expect(metrics.increments).toEqual(['email_sends.failed']);
    });

    it('counts a retry when BullMQ runs the job again, then the send', async () => {
      const metrics = new RecordingOpsMetrics();
      const retried = createMock<Job<DispatchNotificationJobPayload>>({
        data: { outboxId: BOB_ROW },
        attemptsMade: 1,
      });

      await new DispatchNotificationProcessor(outbox, email, new KindRenderer(), metrics).process(
        retried,
      );

      expect(metrics.increments).toEqual(['job_retries.notification-dispatch', 'email_sends.ok']);
    });

    it('counts nothing for a row that was already sent', async () => {
      const metrics = new RecordingOpsMetrics();
      const processorWithMetrics = new DispatchNotificationProcessor(
        outbox,
        email,
        new KindRenderer(),
        metrics,
      );
      await processorWithMetrics.process(jobFor(BOB_ROW));

      await processorWithMetrics.process(jobFor(BOB_ROW));

      expect(metrics.increments).toEqual(['email_sends.ok']);
    });
  });
});
