import { beforeEach, describe, expect, it } from 'vitest';
import type { CategoryDto } from '../../../contract/dto.js';
import { RecordingHttpClient } from '../../../test/RecordingHttpClient.js';
import { CategoriesApi, isCategoryEditable } from '../CategoriesApi.js';

const groceries: CategoryDto = {
  id: 'cat-1',
  name: 'Groceries',
  kind: 'expense',
  icon: 'tag',
  color: '#6B7280',
  isSystem: false,
  seedKey: null,
  privacy: 'full_detail',
  archived: false,
  archivedAt: null,
  createdAt: '2026-10-01T00:00:00.000Z',
};

describe('CategoriesApi', () => {
  let http: RecordingHttpClient;
  let api: CategoriesApi;

  beforeEach(() => {
    http = new RecordingHttpClient();
    api = new CategoriesApi(http);
  });

  it('lists active categories by default and archived ones on request', async () => {
    http.respondWith([groceries], [groceries]);

    expect(await api.list()).toEqual([groceries]);
    await api.list({ includeArchived: true });

    expect(http.calls).toEqual([
      { method: 'GET', url: '/categories' },
      { method: 'GET', url: '/categories?includeArchived=true' },
    ]);
  });

  it('creates and patches categories with the contract bodies', async () => {
    http.respondWith(groceries, { ...groceries, name: 'Food' });

    await api.create({ name: 'Groceries', kind: 'expense' });
    const updated = await api.update('cat-1', { name: 'Food' });

    expect(updated.name).toBe('Food');
    expect(http.calls).toEqual([
      { method: 'POST', url: '/categories', body: { name: 'Groceries', kind: 'expense' } },
      { method: 'PATCH', url: '/categories/cat-1', body: { name: 'Food' } },
    ]);
  });

  it("sets the member's own privacy level on the per-member endpoint (PRIV-001)", async () => {
    http.respondWith({ ...groceries, privacy: 'total_with_counts' });

    const updated = await api.setOwnPrivacy('cat-1', 'total_with_counts');

    expect(updated.privacy).toBe('total_with_counts');
    expect(http.calls).toEqual([
      {
        method: 'PUT',
        url: '/categories/cat-1/privacy/me',
        body: { level: 'total_with_counts' },
      },
    ]);
  });
});

describe('isCategoryEditable', () => {
  it('rejects seeded system categories', () => {
    expect(isCategoryEditable(groceries)).toBe(true);
    expect(isCategoryEditable({ ...groceries, isSystem: true, seedKey: 'expense.groceries' })).toBe(
      false,
    );
  });
});
