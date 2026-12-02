import { describe, expect, it, vi } from 'vitest';
import { BankConnectionsStore } from './BankConnectionsStore.js';
import type { Bank, ConsentBrowser } from './BankConnectionsStore.js';

const ID = '01900000-0000-7000-8000-000000000001';
const RETURN = 'powerbudget://bank/consent/callback';
const BANK: Bank = { id: 'PL:mBank', name: 'mBank', provider: 'enable_banking' };

function res<T>(data: T): Promise<{ status: number; data: T; headers: Record<string, string> }> {
  return Promise.resolve({ status: 200, data, headers: {} });
}

function setup(browserResult: Awaited<ReturnType<ConsentBrowser['open']>>) {
  const get = vi.fn().mockImplementation(() => res([]));
  const post = vi.fn().mockImplementation(() => res({ consentUrl: 'https://bank.test/c' }));
  const open = vi.fn().mockResolvedValue(browserResult);
  const store = new BankConnectionsStore({ get, post }, { open });

  return { store, get, post, open };
}

describe('BankConnectionsStore.connect', () => {
  it('completes the consent named by the returned state and reloads the list', async () => {
    const { store, get } = setup({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac`,
    });

    await store.connect(BANK);

    expect(store.outcome).toBe('ok');
    expect(store.connecting).toBe(false);
    expect(get).toHaveBeenCalledWith(
      `/bank-connections/${ID}/complete?code=abc&state=${ID}.m%7En.mac`,
    );
    expect(get).toHaveBeenCalledWith('/bank-connections');
  });

  it('reports cancelled when the browser closes, without completing anything', async () => {
    const { store, get } = setup({ kind: 'closed' });

    await store.connect(BANK);

    expect(store.outcome).toBe('cancelled');
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    ['status=error', `${RETURN}?status=error`],
    ['a state that names no connection', `${RETURN}?status=ok&code=a&state=garbage`],
  ])('reports an error for %s', async (_name, url) => {
    const { store, get } = setup({ kind: 'returned', url });

    await store.connect(BANK);

    expect(store.outcome).toBe('error');
    expect(get).not.toHaveBeenCalled();
  });

  it('reports an error when the API refuses to start the consent', async () => {
    const { store, open, post } = setup({ kind: 'closed' });
    post.mockRejectedValueOnce(new Error('HTTP 403'));

    await store.connect(BANK);

    expect(store.outcome).toBe('error');
    expect(open).not.toHaveBeenCalled();
  });

  it('reports an error when the completion call fails', async () => {
    const { store, get } = setup({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac`,
    });
    get.mockRejectedValueOnce(new Error('HTTP 404'));

    await store.connect(BANK);

    expect(store.outcome).toBe('error');
  });
});

describe('BankConnectionsStore loading', () => {
  it('names connections by display name and keeps the catalogue entry provider', async () => {
    const { store, get } = setup({ kind: 'closed' });
    get.mockReturnValueOnce(
      res([
        {
          id: 'c1',
          bankId: 'PL:mBank',
          status: 'active',
          expiresAt: null,
          provider: 'enable_banking',
        },
      ]),
    );
    get.mockReturnValueOnce(
      res([{ bankId: 'PL:mBank', name: 'mBank', provider: 'wise_personal', countryCode: 'PL' }]),
    );

    await store.loadConnections();
    await store.loadCatalogue();

    expect(store.connections.map((row) => row.name)).toEqual(['mBank']);
    expect(store.catalogue).toEqual([{ id: 'PL:mBank', name: 'mBank', provider: 'wise_personal' }]);
  });

  it('marks a failed load as an error', async () => {
    const { store, get } = setup({ kind: 'closed' });
    get.mockRejectedValue(new Error('HTTP 500'));

    await store.loadConnections();
    await store.loadCatalogue();

    expect([store.connectionsStatus, store.catalogueStatus]).toEqual(['error', 'error']);
  });
});
