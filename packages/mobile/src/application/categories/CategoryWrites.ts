import type { CategoryDto, UpdateCategoryDto } from '@power-budget/shared-app/contract';

/** The one call the queue needs from `CategoriesApi`. */
export interface CategoryWriteApi {
  update(categoryId: string, body: UpdateCategoryDto): Promise<CategoryDto>;
}

/** What one write leaves behind. */
export interface CategoryWriteOutcome {
  /** True when no later write of the category waits or runs: only then may the row be replaced. */
  readonly settled: boolean;
  /** The row the server last confirmed: the answer of this write, or the row before it when refused. */
  readonly row: CategoryDto;
  readonly failed: boolean;
  readonly failure: unknown;
}

/**
 * Sends the rename and archive writes of a category one at a time in the order made, so an
 * older request can never reach the server, or answer, after a newer one. One instance is
 * shared by every screen, so a screen opened while a write is pending joins its queue.
 */
export class CategoryWrites {
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, number>();
  private readonly confirmed = new Map<string, CategoryDto>();

  constructor(private readonly api: CategoryWriteApi) {}

  /** Remembers the rows a list answer returned, except those a write is still changing. */
  confirm(rows: readonly CategoryDto[]): void {
    for (const row of rows) {
      if ((this.pending.get(row.id) ?? 0) === 0) {
        this.confirmed.set(row.id, row);
      }
    }
  }

  request(category: CategoryDto, changes: UpdateCategoryDto): Promise<CategoryWriteOutcome> {
    const id = category.id;
    if (!this.confirmed.has(id)) {
      this.confirmed.set(id, category);
    }
    this.pending.set(id, (this.pending.get(id) ?? 0) + 1);
    const run = (this.tails.get(id) ?? Promise.resolve()).then(() => this.send(id, changes));
    this.tails.set(id, run);

    return run;
  }

  private async send(id: string, changes: UpdateCategoryDto): Promise<CategoryWriteOutcome> {
    try {
      const updated = await this.api.update(id, changes);
      this.confirmed.set(id, updated);

      return { settled: this.finish(id), row: updated, failed: false, failure: null };
    } catch (failure) {
      return { settled: this.finish(id), row: this.rowOf(id), failed: true, failure };
    }
  }

  private finish(id: string): boolean {
    const left = (this.pending.get(id) ?? 1) - 1;
    this.pending.set(id, left);

    return left === 0;
  }

  private rowOf(id: string): CategoryDto {
    const row = this.confirmed.get(id);
    if (row === undefined) {
      throw new Error(`category ${id} has no confirmed row`);
    }

    return row;
  }
}
