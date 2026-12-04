import { describe, it, expect, vi } from 'vitest';
import type { CategoryDto, CategoryPrivacyDto } from '@power-budget/shared-app/contract';
import { OwnPrivacyWrites, type OwnPrivacyApi } from './OwnPrivacyWrites.js';

interface Deferred {
  readonly level: CategoryPrivacyDto;
  resolve(): void;
  reject(error: Error): void;
}

function makeApi(): { api: OwnPrivacyApi; calls: Deferred[]; sent: string[] } {
  const calls: Deferred[] = [];
  const sent: string[] = [];
  const setOwnPrivacy = vi.fn((categoryId: string, level: CategoryPrivacyDto) => {
    sent.push(`${categoryId}:${level}`);

    return new Promise<CategoryDto>((resolve, reject) => {
      calls.push({
        level,
        resolve: () => resolve({ id: categoryId, privacy: level } as CategoryDto),
        reject,
      });
    });
  });

  return { api: { setOwnPrivacy }, calls, sent };
}

const cat = { id: 'c1', privacy: 'full_detail' } as const;

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('OwnPrivacyWrites', () => {
  it('sends changes made while a request is in flight in order, and only the last wanted level', async () => {
    const { api, calls, sent } = makeApi();
    const writes = new OwnPrivacyWrites(api);

    const first = writes.request(cat, 'total_with_counts');
    const second = writes.request(cat, 'full_detail');
    const third = writes.request(cat, 'total_only');
    expect(sent).toEqual(['c1:total_with_counts']);

    calls[0]!.resolve();
    await flush();
    expect(sent).toEqual(['c1:total_with_counts', 'c1:total_only']);
    calls[1]!.resolve();

    const outcome = { level: 'total_only', failure: null, failed: false };
    expect(await second).toEqual(outcome);
    expect(await third).toEqual(outcome);
    expect(await first).toEqual(outcome);
  });

  it('ends on the later level when the first request fails and the second succeeds', async () => {
    const { api, calls } = makeApi();
    const writes = new OwnPrivacyWrites(api);

    const first = writes.request(cat, 'total_with_counts');
    void writes.request(cat, 'total_only');
    calls[0]!.reject(new Error('boom'));
    await flush();
    calls[1]!.resolve();

    expect(await first).toEqual({ level: 'total_only', failure: null, failed: false });
  });

  it('reports the level the server confirmed when the last request fails', async () => {
    const { api, calls } = makeApi();
    const writes = new OwnPrivacyWrites(api);
    const failure = new Error('boom');

    const first = writes.request(cat, 'total_with_counts');
    void writes.request(cat, 'total_only');
    calls[0]!.resolve();
    await flush();
    calls[1]!.reject(failure);

    expect(await first).toEqual({ level: 'total_with_counts', failure, failed: true });
  });

  it('reports the level before the change when the only request fails', async () => {
    const { api, calls } = makeApi();
    const writes = new OwnPrivacyWrites(api);
    const failure = new Error('boom');

    const only = writes.request(cat, 'total_only');
    calls[0]!.reject(failure);

    expect(await only).toEqual({ level: 'full_detail', failure, failed: true });
  });

  it('gives a call that joins a running queue the same outcome, also when the write fails', async () => {
    const { api, calls } = makeApi();
    const writes = new OwnPrivacyWrites(api);
    const failure = new Error('boom');

    const opener = writes.request(cat, 'total_with_counts');
    const joiner = writes.request(cat, 'total_only');
    calls[0]!.reject(failure);
    await flush();
    calls[1]!.reject(failure);

    const expected = { level: 'full_detail', failure, failed: true };
    expect(await joiner).toEqual(expected);
    expect(await opener).toEqual(expected);
  });

  it('lists the categories with a pending change and their outcome, none once drained', async () => {
    const { api, calls } = makeApi();
    const writes = new OwnPrivacyWrites(api);
    expect(writes.pending().size).toBe(0);

    const opener = writes.request(cat, 'total_only');
    const pending = writes.pending();
    expect([...pending.keys()]).toEqual(['c1']);
    calls[0]!.resolve();

    expect(await pending.get('c1')).toEqual(await opener);
    expect(writes.pending().size).toBe(0);
  });

  it('does not make two categories wait for each other', async () => {
    const { api, sent } = makeApi();
    const writes = new OwnPrivacyWrites(api);

    void writes.request(cat, 'total_only');
    void writes.request({ id: 'c2', privacy: 'full_detail' }, 'total_only');

    expect(sent).toEqual(['c1:total_only', 'c2:total_only']);
  });

  it('starts a fresh queue once the previous one drained', async () => {
    const { api, calls, sent } = makeApi();
    const writes = new OwnPrivacyWrites(api);

    const first = writes.request(cat, 'total_only');
    calls[0]!.resolve();
    await first;
    const next = writes.request({ id: 'c1', privacy: 'total_only' }, 'full_detail');
    calls[1]!.resolve();

    expect(sent).toEqual(['c1:total_only', 'c1:full_detail']);
    expect(await next).toEqual({ level: 'full_detail', failure: null, failed: false });
  });
});
