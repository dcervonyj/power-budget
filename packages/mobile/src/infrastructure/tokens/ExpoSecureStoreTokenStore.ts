import * as SecureStore from 'expo-secure-store';
import type { SecureTokenStore } from '@power-budget/shared-app/infrastructure';

const ACCESS_KEY = 'pb_access_token';
const REFRESH_KEY = 'pb_refresh_token';

export type TokenStoreListener = () => void;

/**
 * Tokens live in SecureStore, whose reads are async, while SecureTokenStore (used by the
 * API client interceptors) is sync. So the tokens are mirrored in memory: `load()` fills the
 * cache once at startup (before the navigator renders), writes update memory first and then
 * persist. Subscribers are told whenever the signed-in state may have changed (login, logout,
 * refresh failure) so navigation can react.
 */
export class ExpoSecureStoreTokenStore implements SecureTokenStore {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  /** Single write queue: SecureStore writes never interleave. */
  private writes: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<TokenStoreListener>();

  getAccessToken(): string | null {
    return this.accessToken;
  }

  getRefreshToken(): string | null {
    return this.refreshToken;
  }

  isAuthenticated(): boolean {
    return this.accessToken !== null;
  }

  async load(): Promise<void> {
    this.accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
    this.refreshToken = await SecureStore.getItemAsync(REFRESH_KEY);
    this.notify();
  }

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
    this.notify();
    await this.persist();
  }

  /**
   * Swaps in a new access token while keeping whatever refresh token is current now (a 401
   * refresh may have rotated it). Returns false and changes nothing when the user signed out.
   */
  async setAccessToken(accessToken: string): Promise<boolean> {
    if (this.refreshToken === null) {
      return false;
    }
    this.accessToken = accessToken;
    this.notify();
    await this.persist();

    return this.refreshToken !== null;
  }

  async clearTokens(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
    this.notify();
    await this.persist();
  }

  subscribe(listener: TokenStoreListener): () => void {
    this.listeners.add(listener);

    return this.unsubscribe.bind(this, listener);
  }

  private unsubscribe(listener: TokenStoreListener): void {
    this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * Every session change (sign-in, sign-out, refresh rotation, invite-accept swap) updates memory
   * first and then queues one write. The queued write stores the memory state as it is when it
   * runs, never the value captured when it was queued, so a late write cannot bring back an
   * older account's or an older rotation's token and the storage ends equal to memory.
   */
  private persist(): Promise<void> {
    const run = this.writes.then(this.writeCurrent.bind(this));
    this.writes = run.catch(this.ignore);

    return run;
  }

  private ignore(): void {
    // A failed write must not block the queue; the caller of that write sees the error.
  }

  private async writeCurrent(): Promise<void> {
    const access = this.accessToken;
    const refresh = this.refreshToken;
    if (access === null || refresh === null) {
      await SecureStore.deleteItemAsync(ACCESS_KEY);
      await SecureStore.deleteItemAsync(REFRESH_KEY);

      return;
    }
    await SecureStore.setItemAsync(ACCESS_KEY, access);
    await SecureStore.setItemAsync(REFRESH_KEY, refresh);
  }
}
