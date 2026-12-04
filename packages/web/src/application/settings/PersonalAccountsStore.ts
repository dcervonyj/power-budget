import { makeAutoObservable } from 'mobx';
import type { AccountDto } from '@power-budget/shared-app/contract';

export interface PersonalAccountsApi {
  accounts(): Promise<AccountDto[]>;
  setPersonal(accountId: string, isPersonal: boolean): Promise<AccountDto>;
}

export type PersonalAccountsLoadState = 'idle' | 'loading' | 'ready' | 'failed';

/**
 * The caller's own accounts with their "personal" mark (ACC-001). A personal account stays out
 * of shared household totals, shared plans and household emails, for every period.
 */
export class PersonalAccountsStore {
  loadState: PersonalAccountsLoadState = 'idle';
  accounts: readonly AccountDto[] = [];
  savingIds: readonly string[] = [];
  /** The account whose last change was refused; its switch shows the stored value again. */
  failedId: string | null = null;

  private readonly api: PersonalAccountsApi;
  /** Bumped when the session ends, so a late answer for the previous user is dropped. */
  private session = 0;

  constructor(api: PersonalAccountsApi) {
    this.api = api;
    makeAutoObservable<PersonalAccountsStore, 'api' | 'session'>(this, {
      api: false,
      session: false,
    });
  }

  async load(): Promise<void> {
    const session = this.session;
    this.loadState = 'loading';
    try {
      const accounts = await this.api.accounts();
      if (session === this.session) {
        this.accounts = accounts;
        this.loadState = 'ready';
      }
    } catch {
      if (session === this.session) {
        this.loadState = 'failed';
      }
    }
  }

  async setPersonal(accountId: string, isPersonal: boolean): Promise<void> {
    if (this.savingIds.includes(accountId)) {
      return;
    }
    const session = this.session;
    this.savingIds = [...this.savingIds, accountId];
    this.failedId = null;
    try {
      const saved = await this.api.setPersonal(accountId, isPersonal);
      if (session === this.session) {
        this.replace(saved);
      }
    } catch {
      if (session === this.session) {
        this.failedId = accountId;
      }
    } finally {
      if (session === this.session) {
        this.savingIds = this.savingIds.filter((id) => id !== accountId);
      }
    }
  }

  resetSession(): void {
    this.session += 1;
    this.loadState = 'idle';
    this.accounts = [];
    this.savingIds = [];
    this.failedId = null;
  }

  private replace(saved: AccountDto): void {
    this.accounts = this.accounts.map((account) => (account.id === saved.id ? saved : account));
  }
}
