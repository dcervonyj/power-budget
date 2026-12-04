import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
const latency = { slowFirstWrites: 0 };

function after(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Instrumented fake: the first N writes are slow, so an unqueued older write lands last. */
async function delayed(): Promise<void> {
  if (latency.slowFirstWrites > 0) {
    latency.slowFirstWrites -= 1;
    await after(30);
  } else {
    await after(0);
  }
}

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn((key: string) => Promise.resolve(storage.get(key) ?? null)),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    await delayed();
    storage.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    await delayed();
    storage.delete(key);
  }),
}));

import { ExpoSecureStoreTokenStore } from '../../infrastructure/tokens/ExpoSecureStoreTokenStore.js';
import { HouseholdStore } from './HouseholdStore.js';

const OWNER = { userId: 'me', role: 'owner', email: 'a@b.co', displayName: 'A', joinedAt: '' };

function build(
  tokens: ExpoSecureStoreTokenStore,
  acceptInvite: () => Promise<{ householdId: string; accessToken: string }>,
): HouseholdStore {
  const households = {
    members: vi.fn().mockResolvedValue([OWNER]),
    invites: vi.fn().mockResolvedValue([]),
    invite: vi.fn(),
    resendInvite: vi.fn(),
    revokeInvite: vi.fn(),
    acceptInvite,
  };
  const http = { get: vi.fn().mockResolvedValue({ data: { id: 'me', householdId: 'h1' } }) };

  return new HouseholdStore(households, http, tokens);
}

describe('HouseholdStore token writes through the real token store', () => {
  beforeEach(() => {
    storage.clear();
    latency.slowFirstWrites = 0;
  });

  it('keeps the refresh token a concurrent 401 refresh rotated during the accept', async () => {
    const tokens = new ExpoSecureStoreTokenStore();
    await tokens.setTokens('a1', 'r1');
    const store = build(tokens, async () => {
      await tokens.setTokens('a-refreshed', 'r-rotated');

      return { householdId: 'h1', accessToken: 'a-joined' };
    });

    await store.join('invite-token');

    expect(tokens.getRefreshToken()).toBe('r-rotated');
    expect(storage.get('pb_refresh_token')).toBe('r-rotated');
    expect(storage.get('pb_access_token')).toBe('a-joined');
  });

  it('swaps the access token on a successful accept without a race', async () => {
    const tokens = new ExpoSecureStoreTokenStore();
    await tokens.setTokens('a1', 'r1');
    const store = build(tokens, () =>
      Promise.resolve({ householdId: 'h1', accessToken: 'a-joined' }),
    );

    await store.join('invite-token');

    expect(store.joined).toBe(true);
    expect(storage.get('pb_access_token')).toBe('a-joined');
    expect(storage.get('pb_refresh_token')).toBe('r1');
  });

  it('leaves storage empty when sign-out lands while the accept write is pending', async () => {
    const tokens = new ExpoSecureStoreTokenStore();
    await tokens.setTokens('a1', 'r1');
    const store = build(tokens, () =>
      Promise.resolve({ householdId: 'h1', accessToken: 'a-joined' }),
    );
    latency.slowFirstWrites = 1;

    const joining = store.join('invite-token');
    await after(5);
    store.resetSession();
    await tokens.clearTokens();
    await joining;

    expect(tokens.isAuthenticated()).toBe(false);
    expect(storage.size).toBe(0);
  });

  it('keeps only the new account pair when sign-out and a new sign-in follow a pending old write', async () => {
    const tokens = new ExpoSecureStoreTokenStore();
    await tokens.setTokens('a1', 'r1');
    const store = build(tokens, () =>
      Promise.resolve({ householdId: 'h1', accessToken: 'a-old-joined' }),
    );
    latency.slowFirstWrites = 1;

    const joining = store.join('invite-token');
    await after(5);
    store.resetSession();
    await tokens.clearTokens();
    await tokens.setTokens('a-new', 'r-new');
    await joining;

    expect(storage.get('pb_access_token')).toBe('a-new');
    expect(storage.get('pb_refresh_token')).toBe('r-new');
    expect(tokens.getAccessToken()).toBe('a-new');
  });
});
