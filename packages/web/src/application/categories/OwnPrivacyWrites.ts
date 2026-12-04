import type { CategoryDto, CategoryPrivacyDto } from '@power-budget/shared-app/contract';

/** The one call the queue needs from `CategoriesApi`. */
export interface OwnPrivacyApi {
  setOwnPrivacy(categoryId: string, level: CategoryPrivacyDto): Promise<CategoryDto>;
}

/** Where a category stands once no change of it is waiting or in flight. */
export interface OwnPrivacyOutcome {
  /** The level the server holds: the last one it confirmed, or the level before the changes. */
  readonly level: CategoryPrivacyDto;
  /** The error of the last request, when that request was refused. */
  readonly failure: unknown;
  readonly failed: boolean;
}

interface CategoryQueue {
  /** The newest level the member chose that has not been sent yet. */
  wanted: CategoryPrivacyDto | null;
  confirmed: CategoryPrivacyDto;
  failure: unknown;
  failed: boolean;
  /** Settles when nothing is waiting or in flight; every caller of the category gets it. */
  outcome: Promise<OwnPrivacyOutcome>;
}

/**
 * Sends a member's own privacy changes (PRIV-001) one at a time per category, so two
 * quick changes can never reach the server, or come back, out of order: the level
 * chosen last is always the level sent last. A choice made while a request is in
 * flight replaces any older waiting one.
 */
export class OwnPrivacyWrites {
  private readonly queues = new Map<string, CategoryQueue>();

  constructor(private readonly api: OwnPrivacyApi) {}

  /**
   * Queues `level` for the category. Every call for the same category, including one made
   * by a screen opened after an earlier one was closed, resolves with the same outcome:
   * where the category stands once everything queued has been sent.
   */
  request(
    category: Pick<CategoryDto, 'id' | 'privacy'>,
    level: CategoryPrivacyDto,
  ): Promise<OwnPrivacyOutcome> {
    const running = this.queues.get(category.id);
    if (running !== undefined) {
      running.wanted = level;

      return running.outcome;
    }
    const queue: CategoryQueue = {
      wanted: level,
      confirmed: category.privacy,
      failure: null,
      failed: false,
      outcome: Promise.resolve({ level: category.privacy, failure: null, failed: false }),
    };
    this.queues.set(category.id, queue);
    queue.outcome = this.run(category.id, queue);

    return queue.outcome;
  }

  /**
   * The categories with a change still waiting or in flight, each with the outcome it will
   * settle with. A screen opened while a write is pending subscribes to these, so it ends on
   * the level the server holds and shows the error of a refused write, though it sent none.
   */
  pending(): ReadonlyMap<string, Promise<OwnPrivacyOutcome>> {
    const outcomes = new Map<string, Promise<OwnPrivacyOutcome>>();
    for (const [categoryId, queue] of this.queues) {
      outcomes.set(categoryId, queue.outcome);
    }

    return outcomes;
  }

  private async run(categoryId: string, queue: CategoryQueue): Promise<OwnPrivacyOutcome> {
    try {
      await this.drain(categoryId, queue);
    } finally {
      this.queues.delete(categoryId);
    }

    return { level: queue.confirmed, failure: queue.failure, failed: queue.failed };
  }

  private async drain(categoryId: string, queue: CategoryQueue): Promise<void> {
    while (queue.wanted !== null) {
      const level = queue.wanted;
      queue.wanted = null;
      try {
        queue.confirmed = (await this.api.setOwnPrivacy(categoryId, level)).privacy;
        queue.failed = false;
        queue.failure = null;
      } catch (failure) {
        queue.failed = true;
        queue.failure = failure;
      }
    }
  }
}
