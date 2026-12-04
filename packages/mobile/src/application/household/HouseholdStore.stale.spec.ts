import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { HouseholdStore } from './HouseholdStore.js';
import type { HouseholdTokens } from './HouseholdStore.js';

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  const holder: { resolve: (value: T) => void } = { resolve: () => undefined };
  const promise = new Promise<T>((resolve) => {
    holder.resolve = resolve;
  });

  return { promise, resolve: (value) => holder.resolve(value) };
}

function profile(householdId: string | null): { data: { id: string; householdId: string | null } } {
  return { data: { id: 'me', householdId } };
}

function failAfter(): never {
  throw new Error('late failure');
}

const OWNER = { userId: 'me', role: 'owner', email: 'a@b.co', displayName: 'A', joinedAt: '' };

function build(over: {
  get?: Mock;
  members?: Mock;
  invites?: Mock;
  invite?: Mock;
  acceptInvite?: Mock;
  setAccessToken?: HouseholdTokens['setAccessToken'];
}): HouseholdStore {
  const households = {
    members: over.members ?? vi.fn().mockResolvedValue([OWNER]),
    invites: over.invites ?? vi.fn().mockResolvedValue([]),
    invite: over.invite ?? vi.fn().mockResolvedValue({}),
    resendInvite: vi.fn(),
    revokeInvite: vi.fn(),
    acceptInvite: over.acceptInvite ?? vi.fn().mockResolvedValue({ accessToken: 'a' }),
  };
  const http = {
    get: over.get ?? vi.fn().mockResolvedValue(profile('h1')),
  };
  const tokens: HouseholdTokens = {
    getRefreshToken: vi.fn().mockReturnValue('refresh'),
    setAccessToken: over.setAccessToken ?? vi.fn().mockResolvedValue(true),
  };

  return new HouseholdStore(households, http, tokens);
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe('HouseholdStore stale session', () => {
  it('join: does not mark joined or reload when the session ended while tokens were stored', async () => {
    const stored = deferred<boolean>();
    const get = vi.fn().mockResolvedValue(profile('h1'));
    const store = build({ setAccessToken: () => stored.promise, get });

    const joining = store.join('tok');
    await flush();
    store.resetSession();
    stored.resolve(true);
    await joining;

    expect(store.joined).toBe(false);
    expect(store.joinBusy).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(store.status).toBe('idle');
  });

  it('join: does not mark joined or reload when the session owner refused the write (signed out)', async () => {
    const get = vi.fn().mockResolvedValue(profile('h1'));
    const store = build({ setAccessToken: vi.fn().mockResolvedValue(false), get });

    await store.join('tok');

    expect(store.joined).toBe(false);
    expect(store.joinBusy).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it('join: a stale accept answer does not land on the new session', async () => {
    const accept = deferred<{ accessToken: string }>();
    const store = build({ acceptInvite: vi.fn(() => accept.promise) });

    const joining = store.join('tok');
    await flush();
    store.resetSession();
    accept.resolve({ accessToken: 'late' });
    await joining;

    expect(store.joined).toBe(false);
    expect(store.joinError).toBeNull();
  });

  it('join: a stale accept failure does not land on the new session', async () => {
    const accept = deferred<undefined>();
    const store = build({ acceptInvite: vi.fn(() => accept.promise.then(failAfter)) });

    const joining = store.join('tok');
    await flush();
    store.resetSession();
    accept.resolve(undefined);
    await joining;

    expect(store.joinError).toBeNull();
    expect(store.joinBusy).toBe(false);
  });

  it('load: a stale members answer does not land after the session ended', async () => {
    const members = deferred<unknown[]>();
    const store = build({ members: vi.fn(() => members.promise) });

    const loading = store.load();
    await flush();
    store.resetSession();
    members.resolve([OWNER]);
    await loading;

    expect(store.members).toEqual([]);
    expect(store.userId).toBe('');
    expect(store.status).toBe('idle');
  });

  it('load: a stale no-household answer does not land after the session ended', async () => {
    const answer = deferred<ReturnType<typeof profile>>();
    const store = build({ get: vi.fn(() => answer.promise) });

    const loading = store.load();
    store.resetSession();
    answer.resolve(profile(null));
    await loading;

    expect(store.status).toBe('idle');
  });

  it('load: a stale failure does not land after the session ended', async () => {
    const answer = deferred<undefined>();
    const store = build({ get: vi.fn(() => answer.promise.then(failAfter)) });

    const loading = store.load();
    store.resetSession();
    answer.resolve(undefined);
    await loading;

    expect(store.status).toBe('idle');
  });

  it('invite action: a stale invites answer does not land after the session ended', async () => {
    const invites = deferred<unknown[]>();
    const store = build({ invites: vi.fn(() => invites.promise) });

    const sending = store.sendInvite('p@x.co');
    await flush();
    store.resetSession();
    invites.resolve([{ id: 'i' }]);
    await sending;

    expect(store.invites).toEqual([]);
    expect(store.inviteNotice).toBeNull();
    expect(store.inviteBusy).toBe(false);
  });

  it('invite action: a stale failure does not land after the session ended', async () => {
    const gate = deferred<undefined>();
    const store = build({ invite: vi.fn(() => gate.promise.then(failAfter)) });

    const sending = store.sendInvite('p@x.co');
    store.resetSession();
    gate.resolve(undefined);
    await sending;

    expect(store.inviteError).toBeNull();
    expect(store.inviteBusy).toBe(false);
  });
});
