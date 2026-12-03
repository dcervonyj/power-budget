import type { NotificationEventId } from '@power-budget/core';
import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import {
  MAX_DISPATCH_ATTEMPTS,
  type NotificationOutboxRow,
} from '../../../domain/notifications/entities.js';
import type {
  NotificationRepository,
  EmailChannel,
  TemplateRenderer,
  NotificationClaim,
} from '../../../domain/notifications/ports.js';
import {
  QUEUE_NOTIFICATION_DISPATCH,
  WORKER_DRAIN_DELAY_SECONDS,
} from '../../queue/queue.constants.js';
import { NO_OPS_METRICS, type OpsMetrics } from '../../../domain/observability/ports.js';
import type { DispatchNotificationJobPayload } from '../BullMQNotificationDispatchQueue.js';

type SubjectLocale = 'en' | 'uk' | 'ru' | 'pl';

/** Subject per kind and recipient locale; the body comes from the same-named template. */
export const SUBJECT_BY_KIND: Record<
  NotificationOutboxRow['kind'],
  Record<SubjectLocale, string>
> = {
  over_budget_warning: {
    en: 'Budget alert — Power Budget',
    uk: 'Сповіщення про бюджет — Power Budget',
    ru: 'Уведомление о бюджете — Power Budget',
    pl: 'Alert budżetowy — Power Budget',
  },
  over_budget: {
    en: 'Over Budget Alert — Power Budget',
    uk: 'Перевищення бюджету — Power Budget',
    ru: 'Превышение бюджета — Power Budget',
    pl: 'Przekroczenie budżetu — Power Budget',
  },
  weekly_digest: {
    en: 'Your Weekly Budget Summary — Power Budget',
    uk: 'Щотижневий підсумок бюджету — Power Budget',
    ru: 'Еженедельный итог бюджета — Power Budget',
    pl: 'Tygodniowe podsumowanie budżetu — Power Budget',
  },
  sync_missed: {
    en: 'Bank sync is not working — Power Budget',
    uk: 'Синхронізація з банком не працює — Power Budget',
    ru: 'Синхронизация с банком не работает — Power Budget',
    pl: 'Synchronizacja z bankiem nie działa — Power Budget',
  },
  reconnect_reminder: {
    en: 'Bank Connection Expiring — Power Budget',
    uk: 'Термін дії підключення закінчується — Power Budget',
    ru: 'Срок действия подключения истекает — Power Budget',
    pl: 'Połączenie bankowe wygasa — Power Budget',
  },
  magic_link: {
    en: 'Your sign-in link — Power Budget',
    uk: 'Ваше посилання для входу — Power Budget',
    ru: 'Ваша ссылка для входа — Power Budget',
    pl: 'Twój link do logowania — Power Budget',
  },
  email_verification: {
    en: 'Verify your email — Power Budget',
    uk: 'Підтвердіть свою пошту — Power Budget',
    ru: 'Подтвердите свою почту — Power Budget',
    pl: 'Potwierdź swój adres e-mail — Power Budget',
  },
  household_invite: {
    en: 'You are invited to a household — Power Budget',
    uk: 'Запрошення до домогосподарства — Power Budget',
    ru: 'Приглашение в домохозяйство — Power Budget',
    pl: 'Zaproszenie do gospodarstwa domowego — Power Budget',
  },
};

interface Recipient {
  readonly email: string;
  readonly locale: string;
  readonly emailBouncing: boolean;
}

const DEFAULT_LOCALE = 'en';

export type DeliveryOutcome =
  | { readonly status: 'sent' }
  | { readonly status: 'dropped'; readonly reason: string }
  | { readonly status: 'failed'; readonly error: Error }
  | { readonly status: 'retry'; readonly error: Error };

/** Another claim holds the row right now; BullMQ retries the job after its backoff. */
export class NotificationBusyError extends Error {
  constructor(outboxId: string) {
    super(`Notification ${outboxId} is being claimed by another worker`);
    this.name = 'NotificationBusyError';
  }
}

@Processor(QUEUE_NOTIFICATION_DISPATCH, {
  concurrency: 5,
  drainDelay: WORKER_DRAIN_DELAY_SECONDS,
})
export class DispatchNotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(DispatchNotificationProcessor.name);

  constructor(
    private readonly outbox: NotificationRepository,
    private readonly emailChannel: EmailChannel,
    private readonly templateRenderer: TemplateRenderer,
    private readonly metrics: OpsMetrics = NO_OPS_METRICS,
  ) {
    super();
  }

  async process(job: Job<DispatchNotificationJobPayload>): Promise<void> {
    const { outboxId } = job.data;
    if (job.attemptsMade > 0) {
      this.metrics.jobRetry(QUEUE_NOTIFICATION_DISPATCH);
    }

    const notification = await this.outbox.findById(outboxId);
    if (notification === null || notification.sentAt !== null || notification.failedAt !== null) {
      return;
    }

    const claim = await this.outbox.claimForDispatch(outboxId);
    if (claim === null) {
      await this.assertNoLongerPending(outboxId);

      return;
    }

    this.report(outboxId, await this.deliver(claim));
  }

  /** Runs after the claim committed: no transaction or connection is held while sending. Never throws for a delivery failure. */
  private async deliver(claim: NotificationClaim): Promise<DeliveryOutcome> {
    const { notification } = claim;
    const user = this.resolveRecipient(claim);
    if (user === null || user.emailBouncing) {
      await claim.markFailed();

      return {
        status: 'dropped',
        reason: user === null ? 'recipient not found' : 'email bouncing',
      };
    }

    try {
      const html = await this.templateRenderer.render(
        notification.kind,
        user.locale,
        this.buildVariables(notification.payload),
      );
      await this.emailChannel.send({
        to: user.email,
        subject: this.subjectOf(notification.kind, user.locale),
        html,
        idempotencyKey: `notification-${notification.id}`,
      });
    } catch (err) {
      this.metrics.emailSend('failed');

      return this.onDeliveryError(claim, this.toError(err));
    }
    this.metrics.emailSend('ok');

    await claim.markSent();

    return { status: 'sent' };
  }

  private async onDeliveryError(claim: NotificationClaim, error: Error): Promise<DeliveryOutcome> {
    if (claim.notification.attempts >= MAX_DISPATCH_ATTEMPTS) {
      await claim.markFailed();

      return { status: 'failed', error };
    }

    return { status: 'retry', error };
  }

  /** Throws for `retry` so BullMQ schedules the next attempt with backoff. */
  private report(outboxId: string, outcome: DeliveryOutcome): void {
    switch (outcome.status) {
      case 'sent':
        return;
      case 'dropped':
        this.logger.warn({ event: 'notification_dropped', outboxId, reason: outcome.reason });

        return;
      case 'failed':
        this.logger.error({
          event: 'notification_failed',
          outboxId,
          attempt: MAX_DISPATCH_ATTEMPTS,
          reason: outcome.error.message,
        });

        return;
      case 'retry':
        throw outcome.error;
      default: {
        const unreachable: never = outcome;
        throw new Error(`Unknown delivery outcome ${JSON.stringify(unreachable)}`);
      }
    }
  }

  /** A row that is still pending but could not be claimed is held by another claim; retry, it may crash. */
  private async assertNoLongerPending(outboxId: NotificationEventId): Promise<void> {
    const current = await this.outbox.findById(outboxId);
    if (current !== null && current.sentAt === null && current.failedAt === null) {
      throw new NotificationBusyError(outboxId);
    }
  }

  /** A user's address and locale, or the stored address of an invitee without an account. */
  private subjectOf(kind: NotificationOutboxRow['kind'], locale: string): string {
    const subjects = SUBJECT_BY_KIND[kind];
    switch (locale) {
      case 'uk':
        return subjects.uk;
      case 'ru':
        return subjects.ru;
      case 'pl':
        return subjects.pl;
      default:
        return subjects.en;
    }
  }

  private resolveRecipient(claim: NotificationClaim): Recipient | null {
    const { notification } = claim;
    if (notification.recipientUserId !== null) {
      return claim.recipient;
    }
    if (notification.recipientEmail === null) {
      return null;
    }

    return {
      email: notification.recipientEmail,
      locale: notification.recipientLocale ?? DEFAULT_LOCALE,
      emailBouncing: false,
    };
  }

  private toError(err: unknown): Error {
    return err instanceof Error ? err : new Error(String(err));
  }

  private buildVariables(payload: Record<string, unknown>): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(payload)) {
      result[k] = String(v ?? '');
    }

    return result;
  }
}
