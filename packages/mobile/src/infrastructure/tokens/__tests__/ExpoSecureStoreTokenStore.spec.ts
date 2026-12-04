import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn((key: string) => Promise.resolve(storage.get(key) ?? null)),
  setItemAsync: vi.fn((key: string, value: string) => {
    storage.set(key, value);

    return Promise.resolve();
  }),
  deleteItemAsync: vi.fn((key: string) => {
    storage.delete(key);

    return Promise.resolve();
  }),
}));

import { ExpoSecureStoreTokenStore } from '../ExpoSecureStoreTokenStore.js';

describe('ExpoSecureStoreTokenStore', () => {
  beforeEach(() => {
    storage.clear();
  });

  it('returns null from the sync getters until load() has run, then serves the stored tokens', async () => {
    storage.set('pb_access_token', 'a1');
    storage.set('pb_refresh_token', 'r1');
    const store = new ExpoSecureStoreTokenStore();

    expect(store.getAccessToken()).toBeNull();
    expect(store.isAuthenticated()).toBe(false);

    await store.load();

    expect(store.getAccessToken()).toBe('a1');
    expect(store.getRefreshToken()).toBe('r1');
    expect(store.isAuthenticated()).toBe(true);
  });

  it('caches on setTokens and persists to SecureStore', async () => {
    const store = new ExpoSecureStoreTokenStore();

    await store.setTokens('a2', 'r2');

    expect(store.getAccessToken()).toBe('a2');
    expect(storage.get('pb_access_token')).toBe('a2');
    expect(storage.get('pb_refresh_token')).toBe('r2');
  });

  it('setAccessToken keeps the refresh token that is current at write time', async () => {
    const store = new ExpoSecureStoreTokenStore();
    await store.setTokens('a1', 'r1');
    // A 401 refresh rotates the refresh token while an invite accept is in flight.
    await store.setTokens('a-refreshed', 'r-rotated');

    expect(await store.setAccessToken('a-joined')).toBe(true);

    expect(store.getAccessToken()).toBe('a-joined');
    expect(store.getRefreshToken()).toBe('r-rotated');
    expect(storage.get('pb_refresh_token')).toBe('r-rotated');
    expect(storage.get('pb_access_token')).toBe('a-joined');
  });

  it('setAccessToken after sign-out writes nothing and stays signed out', async () => {
    const store = new ExpoSecureStoreTokenStore();
    await store.setTokens('a1', 'r1');
    await store.clearTokens();

    expect(await store.setAccessToken('a-joined')).toBe(false);

    expect(store.isAuthenticated()).toBe(false);
    expect(storage.size).toBe(0);
  });

  it('setAccessToken does not leave the access token behind when sign-out lands mid-write', async () => {
    const store = new ExpoSecureStoreTokenStore();
    await store.setTokens('a1', 'r1');

    const writing = store.setAccessToken('a-joined');
    await store.clearTokens();

    expect(await writing).toBe(false);
    expect(store.isAuthenticated()).toBe(false);
    expect(storage.size).toBe(0);
  });

  it('clears the cache and SecureStore on clearTokens', async () => {
    const store = new ExpoSecureStoreTokenStore();
    await store.setTokens('a3', 'r3');

    await store.clearTokens();

    expect(store.getAccessToken()).toBeNull();
    expect(store.getRefreshToken()).toBeNull();
    expect(storage.size).toBe(0);
  });

  it('notifies subscribers on login and logout until they unsubscribe', async () => {
    const store = new ExpoSecureStoreTokenStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    await store.setTokens('a4', 'r4');
    await store.clearTokens();

    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    await store.setTokens('a5', 'r5');

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('persists the latest state when an older write is still pending (sign-in A, sign-out, sign-in B)', async () => {
    const store = new ExpoSecureStoreTokenStore();

    const first = store.setTokens('a-old', 'r-old');
    const out = store.clearTokens();
    const second = store.setTokens('a-new', 'r-new');
    await Promise.all([first, out, second]);

    expect(storage.get('pb_access_token')).toBe('a-new');
    expect(storage.get('pb_refresh_token')).toBe('r-new');
  });

  it('keeps writing after one write failed', async () => {
    const store = new ExpoSecureStoreTokenStore();
    const secure = await import('expo-secure-store');
    vi.mocked(secure.setItemAsync).mockRejectedValueOnce(new Error('disk'));

    await expect(store.setTokens('a1', 'r1')).rejects.toThrow('disk');
    await store.setTokens('a2', 'r2');

    expect(storage.get('pb_access_token')).toBe('a2');
  });
});
