import { formatMoney, type SupportedLocale, type UserId } from '@power-budget/core';
import { errorType } from '../../../domain/observability/error-types.js';
import type {
  HouseholdMemberRow,
  WeeklyDigestPayload,
  WeeklyDigestSummary,
} from '../../../domain/notifications/entities.js';
import type {
  NotificationRepository,
  WeeklyDigestRun,
  WeeklyDigestSummaryReader,
} from '../../../domain/notifications/ports.js';
import type { Clock } from '../../../domain/shared/ports.js';
import type { EnqueueNotificationUseCase } from './EnqueueNotificationUseCase.js';

const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['en', 'uk', 'ru', 'pl'];

/**
 * Households have no time-zone setting yet, so the digest week is computed in
 * the product's home zone. The worker cron fires on Monday 08:00 in this zone.
 */
export const DEFAULT_DIGEST_TIME_ZONE = 'Europe/Warsaw';

export interface SkippedDigestMember {
  readonly userId: UserId;
  readonly reason: string;
}

export interface WeeklyDigestResult {
  /** Members whose digest failed; the rest of the run went on without them. */
  readonly skipped: readonly SkippedDigestMember[];
}

export class RunWeeklyDigestUseCase {
  constructor(
    private readonly notificationRepo: NotificationRepository,
    private readonly enqueueNotification: EnqueueNotificationUseCase,
    private readonly summaryReader: WeeklyDigestSummaryReader,
    private readonly clock: Clock,
  ) {}

  async execute(timeZone: string = DEFAULT_DIGEST_TIME_ZONE): Promise<WeeklyDigestResult> {
    const now = this.clock.now();
    const members = await this.notificationRepo.listAllHouseholdMembers();
    const periodLabel = this.getIsoWeekLabel(now, timeZone);

    const run = this.summaryReader.startRun(now);
    const skipped: SkippedDigestMember[] = [];

    for (const member of members) {
      if (member.emailBouncing) {
        continue;
      }
      // One failing member (e.g. a missing FX rate) must not stop the other households.
      try {
        await this.digestFor(member, run, periodLabel);
      } catch (err) {
        skipped.push({
          userId: member.userId,
          reason: errorType(err),
        });
      }
    }

    return { skipped };
  }

  private async digestFor(
    member: HouseholdMemberRow,
    run: WeeklyDigestRun,
    periodLabel: string,
  ): Promise<void> {
    // No active plan means nothing to summarise: no digest for this member.
    const summary = await run.read(member);
    if (summary === null) {
      return;
    }

    await this.enqueueNotification.execute({
      recipientUserId: member.userId,
      householdId: member.householdId,
      kind: 'weekly_digest',
      dedupeKey: `${member.householdId}:${member.userId}:${periodLabel}`,
      payload: { ...this.toPayload(member, summary) },
    });
  }

  private toPayload(member: HouseholdMemberRow, summary: WeeklyDigestSummary): WeeklyDigestPayload {
    const locale = this.toSupportedLocale(member.locale);

    return {
      name: member.displayName,
      planName: summary.planName,
      totalSpent: formatMoney(summary.totalSpent, locale),
      totalPlanned: formatMoney(summary.totalPlanned, locale),
      currency: summary.totalSpent.currency,
      periodStart: summary.periodStart,
      periodEnd: summary.periodEnd,
    };
  }

  private toSupportedLocale(locale: string): SupportedLocale {
    return SUPPORTED_LOCALES.find((supported) => supported === locale) ?? 'en';
  }

  /** ISO-8601 week label (e.g. `2026-W53`, `2027-W01`) of the local calendar date in `timeZone`. */
  private getIsoWeekLabel(instant: Date, timeZone: string): string {
    const d = this.toLocalMidnightUtc(instant, timeZone);
    const dayNum = d.getUTCDay() || 7;
    // The ISO week belongs to the year of its Thursday.
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const isoYear = d.getUTCFullYear();
    const yearStart = Date.UTC(isoYear, 0, 1);
    const week = Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);

    return `${isoYear}-W${String(week).padStart(2, '0')}`;
  }

  /** The local calendar date of `instant` in `timeZone`, as a UTC-midnight Date. */
  private toLocalMidnightUtc(instant: Date, timeZone: string): Date {
    // en-CA formats as YYYY-MM-DD.
    const localDate = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);

    return new Date(`${localDate}T00:00:00Z`);
  }
}
