import { describe, expect, it, vi } from 'vitest';
import { BankConnectionsStore } from './BankConnectionsStore.js';
import type { Bank, ConsentBrowser } from './BankConnectionsStore.js';

const ID = '01900000-0000-7000-8000-000000000001';
const RETURN = 'powerbudget://bank/consent/callback';
const CONSENT_URL = `https://bank.test/c?state=${ID}.m~n.mac`;
const BANK: Bank = { id: 'PL:mBank', name: 'mBank', provider: 'enable_banking' };

function res<T>(data: T): Promise<{ status: number; data: T; headers: Record<string, string> }> {
  return Promise.resolve({ status: 200, data, headers: {} });
}

function setup(browserResult: Awaited<ReturnType<ConsentBrowser['open']>>) {
  const get = vi.fn().mockImplementation(() => res([]));
  const post = vi.fn().mockImplementation(() => res({ consentUrl: CONSENT_URL, connectionId: ID }));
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

  it.each([
    ['another connection', `01900000-0000-7000-8000-000000000002.m%7En.mac`],
    ['another nonce of the same connection', `${ID}.m%7Eother.mac`],
  ])('never completes a returned state of %s', async (_name, state) => {
    const { store, get } = setup({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${state}`,
    });

    await store.connect(BANK);

    expect(store.outcome).toBe('error');
    expect(get).not.toHaveBeenCalled();
  });

  it('never completes when the consent URL carries no state to bind to', async () => {
    const { store, get, post } = setup({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac`,
    });
    post.mockImplementation(() => res({ consentUrl: 'https://bank.test/c', connectionId: ID }));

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

describe('BankConnectionsStore session', () => {
  function deferred<T>() {
    const slot: { resolve: (value: T) => void } = { resolve: () => undefined };
    const promise = new Promise<T>((resolve) => {
      slot.resolve = resolve;
    });

    return { promise, resolve: (value: T) => slot.resolve(value) };
  }

  it('drops a list response that arrives after the session changed', async () => {
    const { store, get } = setup({ kind: 'closed' });
    const late = deferred<Awaited<ReturnType<typeof res>>>();
    get.mockReturnValueOnce(late.promise);

    const loading = store.loadConnections();
    store.resetSession();
    late.resolve(
      await res([
        {
          id: 'c1',
          bankId: 'PL:mBank',
          status: 'active',
          expiresAt: null,
          provider: 'enable_banking',
        },
      ]),
    );
    await loading;

    expect(store.connections).toEqual([]);
    expect(store.connectionsStatus).toBe('idle');
  });

  it('drops a catalogue response that arrives after the session changed', async () => {
    const { store, get } = setup({ kind: 'closed' });
    const late = deferred<Awaited<ReturnType<typeof res>>>();
    get.mockReturnValueOnce(late.promise);

    const loading = store.loadCatalogue();
    store.resetSession();
    late.resolve(await res([{ bankId: 'PL:mBank', name: 'mBank', provider: 'enable_banking' }]));
    await loading;

    expect(store.catalogue).toEqual([]);
    expect(store.catalogueStatus).toBe('idle');
  });

  it('clears the previous user data and a pending outcome on reset', async () => {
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
    await store.loadConnections();
    await store.connect(BANK);

    store.resetSession();

    expect([store.connections, store.outcome, store.connecting]).toEqual([[], null, false]);
  });

  it('ignores the outcome of a consent that finishes after the session changed', async () => {
    const { store, open } = setup({ kind: 'closed' });
    const late = deferred<{ kind: 'closed' }>();
    open.mockReturnValueOnce(late.promise);

    const connecting = store.connect(BANK);
    await Promise.resolve();
    store.resetSession();
    late.resolve({ kind: 'closed' });
    await connecting;

    expect(store.outcome).toBeNull();
  });

  it('clears the catalogue when a reload fails', async () => {
    const { store, get } = setup({ kind: 'closed' });
    get.mockReturnValueOnce(
      res([{ bankId: 'PL:mBank', name: 'mBank', provider: 'enable_banking' }]),
    );
    await store.loadCatalogue();
    get.mockRejectedValueOnce(new Error('HTTP 500'));

    await store.loadCatalogue();

    expect(store.catalogue).toEqual([]);
    expect(store.catalogueStatus).toBe('error');
  });
});

describe('BankConnectionsStore.refresh', () => {
  it('posts the refresh, reloads and stops the spinner', async () => {
    const { store, post, get } = setup({ kind: 'closed' });
    post.mockImplementationOnce(() => res({ jobId: null }));

    await store.refresh('c1');

    expect(post).toHaveBeenCalledWith('/bank-connections/c1/refresh', {});
    expect(get).toHaveBeenCalledWith('/bank-connections');
    expect([store.refreshingIds, store.failedRefreshId]).toEqual([[], null]);
  });

  it('flags a failed refresh and stops the spinner', async () => {
    const { store, post } = setup({ kind: 'closed' });
    post.mockRejectedValueOnce(new Error('HTTP 500'));

    await store.refresh('c1');

    expect([store.refreshingIds, store.failedRefreshId]).toEqual([[], 'c1']);
  });
});

describe('BankConnectionsStore stale operations', () => {
  it('does not reload the list when a refresh finishes after the session changed', async () => {
    const { store, post, get } = setup({ kind: 'closed' });
    let release: () => void = () => undefined;
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, data: {}, headers: {} });
        }),
    );

    const refreshing = store.refresh('c1');
    store.resetSession();
    release();
    await refreshing;

    expect(get).not.toHaveBeenCalled();
    expect(store.refreshingIds).toEqual([]);
  });

  it('never completes a consent with the new session when the browser returns after sign-out', async () => {
    const { store, get, open } = setup({ kind: 'closed' });
    let release: (value: { kind: 'returned'; url: string }) => void = () => undefined;
    open.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const connecting = store.connect(BANK);
    await vi.waitFor(() => {
      expect(open).toHaveBeenCalled();
    });
    store.resetSession();
    release({ kind: 'returned', url: `${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac` });
    await connecting;

    expect(get).not.toHaveBeenCalled();
    expect(store.outcome).toBeNull();
  });

  it('retries the failed refresh of the same connection', async () => {
    const { store, post } = setup({ kind: 'closed' });
    post.mockRejectedValueOnce(new Error('HTTP 500'));
    await store.refresh('c1');
    post.mockImplementationOnce(() => res({ jobId: null }));

    await store.refresh(store.failedRefreshId ?? '');

    expect(post).toHaveBeenLastCalledWith('/bank-connections/c1/refresh', {});
    expect(store.failedRefreshId).toBeNull();
  });
});

describe('BankConnectionsStore.reconnect', () => {
  it('starts a consent for the bank of the connection', async () => {
    const { store, post } = setup({ kind: 'closed' });

    await store.reconnect({
      id: 'c1',
      name: 'mBank',
      bankId: 'PL:mBank',
      provider: 'enable_banking',
      status: 'expired',
      expiresAt: null,
    });

    expect(post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PL:mBank',
      redirectUri: 'https://app.power-budget.com/bank/consent/callback',
      client: 'mobile',
    });
    expect(store.outcome).toBe('cancelled');
  });
});

describe('BankConnectionsStore double start', () => {
  it('ignores a second connect while a consent is open', async () => {
    const { store, post, open } = setup({ kind: 'closed' });
    open.mockReturnValue(new Promise(() => undefined));

    void store.connect(BANK);
    await store.connect({ ...BANK, id: 'PL:PKO Bank Polski' });

    expect(post).toHaveBeenCalledTimes(1);
    expect(store.connecting).toBe(true);
  });

  it('ignores a second refresh of the same connection while it is in flight', async () => {
    const { store, post } = setup({ kind: 'closed' });
    post.mockReturnValue(new Promise(() => undefined));

    void store.refresh(ID);
    await store.refresh(ID);

    expect(post).toHaveBeenCalledTimes(1);
    expect(store.refreshingIds).toEqual([ID]);
  });

  it('marks the consent as completing once the browser has come back', async () => {
    const { store, get } = setup({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac`,
    });
    get.mockReturnValue(new Promise(() => undefined));

    void store.connect(BANK);
    await vi.waitFor(() => {
      expect(store.completing).toBe(true);
    });

    expect(store.connecting).toBe(true);
  });
});

describe('BankConnectionsStore reload', () => {
  it('keeps the loaded rows and the ready status while the list reloads', async () => {
    const { store, get } = setup({ kind: 'closed' });
    get.mockReturnValueOnce(
      res([
        {
          id: ID,
          bankId: 'PL:mBank',
          provider: 'enable_banking',
          status: 'active',
          expiresAt: null,
        },
      ]),
    );
    await store.loadConnections();
    get.mockReturnValue(new Promise(() => undefined));

    void store.loadConnections();

    expect(store.connectionsStatus).toBe('ready');
    expect(store.connections).toHaveLength(1);
  });

  it('reports a failed reload as an error and keeps the rows', async () => {
    const { store, get } = setup({ kind: 'closed' });
    get.mockReturnValueOnce(
      res([
        {
          id: ID,
          bankId: 'PL:mBank',
          provider: 'enable_banking',
          status: 'active',
          expiresAt: null,
        },
      ]),
    );
    await store.loadConnections();
    get.mockRejectedValue(new Error('HTTP 500'));

    await store.loadConnections();

    expect(store.connectionsStatus).toBe('error');
    expect(store.connections).toHaveLength(1);
  });
});

describe('BankConnectionsStore.retryConsent', () => {
  it('restarts the consent of the bank that failed', async () => {
    const { store, post } = setup({ kind: 'returned', url: `${RETURN}?status=error` });
    await store.connect(BANK);

    await store.retryConsent();

    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith(
      '/bank-connections',
      expect.objectContaining({ bankId: 'PL:mBank' }),
    );
  });

  it('forgets the bank after a success and on sign-out', async () => {
    const ok = setup({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac`,
    });
    await ok.store.connect(BANK);
    const failed = setup({ kind: 'closed' });
    await failed.store.connect(BANK);
    failed.store.resetSession();

    expect(ok.store.lastBank).toBeNull();
    expect(failed.store.lastBank).toBeNull();
    await failed.store.retryConsent();
    expect(failed.post).toHaveBeenCalledTimes(1);
  });

  it('does not start a second consent while the retry is already running', async () => {
    const { store, post, open } = setup({ kind: 'closed' });
    open.mockReturnValue(new Promise(() => undefined));
    void store.connect(BANK);

    await store.retryConsent();

    expect(post).toHaveBeenCalledTimes(1);
  });
});
