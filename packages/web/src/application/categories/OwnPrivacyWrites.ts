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
   * Queues `level` for the category. Resolves with the outcome when this call started
   * the sending and everything queued meanwhile has been sent; resolves with `null`
   * when a running call already covers the change.
   */
  async request(
    category: Pick<CategoryDto, 'id' | 'privacy'>,
    level: CategoryPrivacyDto,
  ): Promise<OwnPrivacyOutcome | null> {
    const running = this.queues.get(category.id);
    if (running !== undefined) {
      running.wanted = level;

      return null;
    }
    const queue: CategoryQueue = {
      wanted: level,
      confirmed: category.privacy,
      failure: null,
      failed: false,
    };
    this.queues.set(category.id, queue);
    try {
      await this.drain(category.id, queue);
    } finally {
      this.queues.delete(category.id);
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
