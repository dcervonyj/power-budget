import { describe, it, expect, vi } from 'vitest';
import type { CategoryDto, UpdateCategoryDto } from '@power-budget/shared-app/contract';
import { CategoryWrites, type CategoryWriteApi } from './CategoryWrites.js';

interface Call {
  readonly id: string;
  readonly body: UpdateCategoryDto;
  resolve(row: CategoryDto): void;
  reject(error: Error): void;
}

function makeApi(): { api: CategoryWriteApi; calls: Call[] } {
  const calls: Call[] = [];
  const update = vi.fn(
    (id: string, body: UpdateCategoryDto) =>
      new Promise<CategoryDto>((resolve, reject) => {
        calls.push({ id, body, resolve, reject });
      }),
  );

  return { api: { update }, calls };
}

function row(name: string, id = 'c1'): CategoryDto {
  return { id, name } as CategoryDto;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe('CategoryWrites', () => {
  it('sends the writes of one category one at a time, in the order made', async () => {
    const { api, calls } = makeApi();
    const writes = new CategoryWrites(api);

    const first = writes.request(row('Groceries'), { name: 'Food' });
    const second = writes.request(row('Groceries'), { name: 'Food too' });
    await flush();
    expect(calls.map((call) => call.body)).toEqual([{ name: 'Food' }]);

    calls[0]?.resolve(row('Food'));
    await first;
    await flush();
    expect(calls.map((call) => call.body)).toEqual([{ name: 'Food' }, { name: 'Food too' }]);
    calls[1]?.resolve(row('Food too'));
    await second;
  });

  it('marks only the last answer of a category settled, so a stale answer is not applied', async () => {
    const { api, calls } = makeApi();
    const writes = new CategoryWrites(api);

    const first = writes.request(row('Groceries'), { name: 'Food' });
    const second = writes.request(row('Groceries'), { name: 'Food too' });
    await flush();
    calls[0]?.resolve(row('Food'));
    const firstOutcome = await first;
    await flush();
    calls[1]?.resolve(row('Food too'));
    const secondOutcome = await second;

    expect(firstOutcome.settled).toBe(false);
    expect(secondOutcome.settled).toBe(true);
    expect(secondOutcome.row.name).toBe('Food too');
  });

  it('reports a refusal with the last confirmed row, and settled only when nothing else waits', async () => {
    const { api, calls } = makeApi();
    const writes = new CategoryWrites(api);

    const first = writes.request(row('Groceries'), { name: 'Food' });
    const second = writes.request(row('Groceries'), { name: 'Food too' });
    await flush();
    calls[0]?.reject(new Error('conflict'));
    const refused = await first;
    await flush();
    calls[1]?.resolve(row('Food too'));
    await second;

    expect(refused.failed).toBe(true);
    expect(refused.settled).toBe(false);
    expect(refused.row.name).toBe('Groceries');

    const next = writes.request(row('Food too'), { name: 'Bad' });
    await flush();
    calls[2]?.reject(new Error('conflict'));
    const last = await next;
    expect(last.settled).toBe(true);
    expect(last.row.name).toBe('Food too');
  });

  it('shares the queue between callers using the same instance, as reopened screens do', async () => {
    const { api, calls } = makeApi();
    const writes = new CategoryWrites(api);

    const fromOldScreen = writes.request(row('Groceries'), { name: 'Food' });
    const fromNewScreen = writes.request(row('Groceries'), { name: 'Food too' });
    await flush();

    expect(calls).toHaveLength(1);
    calls[0]?.resolve(row('Food'));
    await fromOldScreen;
    await flush();
    expect(calls).toHaveLength(2);
    calls[1]?.resolve(row('Food too'));
    await fromNewScreen;
  });

  it('does not queue writes of different categories behind each other', async () => {
    const { api, calls } = makeApi();
    const writes = new CategoryWrites(api);

    void writes.request(row('A', 'a'), { name: 'A2' });
    void writes.request(row('B', 'b'), { name: 'B2' });
    await flush();

    expect(calls.map((call) => call.id)).toEqual(['a', 'b']);
  });

  it('ignores a list answer for a row a write is still changing', async () => {
    const { api, calls } = makeApi();
    const writes = new CategoryWrites(api);

    const pending = writes.request(row('Groceries'), { name: 'Food' });
    writes.confirm([row('Stale list name')]);
    await flush();
    calls[0]?.reject(new Error('conflict'));
    const outcome = await pending;

    expect(outcome.row.name).toBe('Groceries');
  });
});
