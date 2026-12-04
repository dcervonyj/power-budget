import { makeAutoObservable, runInAction } from 'mobx';
import { bankDisplayName, readApiError } from '@power-budget/shared-app';
import type { HttpClient } from '@power-budget/shared-app';
import type {
  BankCatalogEntryDto,
  BankConnectionDto,
  BankConnectionStatusDto,
  BankConsentLinkDto,
  BankProviderDto,
} from '@power-budget/shared-app/contract';
import { CONSENT_REDIRECT_URI, connectionIdOfState, parseConsentReturn } from './consentReturn.js';

export type BankHttp = Pick<HttpClient, 'get' | 'post'>;

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/** How the last consent ended: the screen shows it once, then the user dismisses it. */
export type ConsentOutcome = 'ok' | 'error' | 'cancelled' | 'requires_totp_enrollment';

const REQUIRES_TOTP_ENROLLMENT = 'requires_totp_enrollment';

/** The system browser: opens the consent page and resolves when the deep link comes back. */
export interface ConsentBrowser {
  open(
    consentUrl: string,
  ): Promise<{ readonly kind: 'returned'; readonly url: string } | { readonly kind: 'closed' }>;
}

export interface Bank {
  readonly id: string;
  readonly name: string;
  readonly provider: BankProviderDto;
}

export interface BankConnectionRow {
  readonly id: string;
  /** The bank's name for people; never the raw id. */
  readonly name: string;
  readonly bankId: string;
  readonly provider: BankProviderDto;
  readonly status: BankConnectionStatusDto;
  readonly expiresAt: Date | null;
}

export class BankConnectionsStore {
  connections: BankConnectionRow[] = [];
  connectionsStatus: LoadStatus = 'idle';
  catalogue: Bank[] = [];
  catalogueStatus: LoadStatus = 'idle';
  /** A consent is open in the browser or being completed. */
  connecting = false;
  /** The browser came back and the consent is being completed with the API. */
  completing = false;
  outcome: ConsentOutcome | null = null;
  /** The bank of the consent that was started last, kept until it succeeds, for Retry. */
  lastBank: Bank | null = null;
  /** Name of the bank of the last consent, for the success notice. */
  outcomeBankName = '';
  /** Connections whose refresh is in flight (the card shows it as updating). */
  refreshingIds: string[] = [];
  /** The connection whose last manual refresh failed (the list stays on screen), else null. */
  failedRefreshId: string | null = null;
  /** Bumped on every session change; a response from an older session is dropped. */
  private session = 0;

  constructor(
    private readonly http: BankHttp,
    private readonly browser: ConsentBrowser,
  ) {
    makeAutoObservable<BankConnectionsStore, 'http' | 'browser' | 'session'>(this, {
      http: false,
      browser: false,
      session: false,
    });
  }

  async loadConnections(): Promise<void> {
    const session = this.session;
    // A reload keeps the rows on screen; only a load with nothing to show is "loading".
    if (this.connections.length === 0) {
      this.connectionsStatus = 'loading';
    }
    try {
      const res = await this.http.get<BankConnectionDto[]>('/bank-connections');
      this.applyConnections(session, res.data);
    } catch {
      this.failConnections(session);
    }
  }

  async loadCatalogue(): Promise<void> {
    const session = this.session;
    this.catalogueStatus = 'loading';
    try {
      const res = await this.http.get<BankCatalogEntryDto[]>('/bank-connections/catalogue');
      this.applyCatalogue(session, res.data);
    } catch {
      this.failCatalogue(session);
    }
  }

  /** Sign-out or session end: the previous user's data goes and their pending requests are dropped. */
  resetSession(): void {
    this.session += 1;
    this.connections = [];
    this.connectionsStatus = 'idle';
    this.catalogue = [];
    this.catalogueStatus = 'idle';
    this.connecting = false;
    this.completing = false;
    this.outcome = null;
    this.outcomeBankName = '';
    this.lastBank = null;
    this.refreshingIds = [];
    this.failedRefreshId = null;
  }

  /** Asks the bank for a new consent for a connection that ended; the same flow as a new bank. */
  async reconnect(row: BankConnectionRow): Promise<void> {
    await this.connect({ id: row.bankId, name: row.name, provider: row.provider });
  }

  async refresh(id: string): Promise<void> {
    if (this.refreshingIds.includes(id)) {
      return;
    }
    const session = this.session;
    this.failedRefreshId = null;
    this.refreshingIds = [...this.refreshingIds, id];
    try {
      await this.http.post(`/bank-connections/${id}/refresh`, {});
      if (session !== this.session) {
        return;
      }
      await this.loadConnections();
    } catch {
      this.setRefreshFailed(session, id);
    } finally {
      this.stopRefreshing(session, id);
    }
  }

  /**
   * Connects a bank: asks the API for a consent page, opens it in the system browser and, when the
   * web callback page sends the app back, completes the consent with the app's own session. The
   * result lands in `outcome`; on success the connection list is reloaded.
   */
  async connect(bank: Bank): Promise<void> {
    if (this.connecting) {
      return;
    }
    const session = this.session;
    this.connecting = true;
    this.outcome = null;
    this.lastBank = bank;
    const outcome = await this.runConsent(session, bank);
    if (session !== this.session) {
      return;
    }
    runInAction(() => {
      this.outcome = outcome;
      this.outcomeBankName = bank.name;
      this.connecting = false;
      this.completing = false;
      if (outcome === 'ok') {
        this.lastBank = null;
      }
    });
    if (outcome === 'ok') {
      await this.loadConnections();
    }
  }

  /** Starts the consent again for the bank of the one that failed; nothing without a known bank. */
  async retryConsent(): Promise<void> {
    const bank = this.lastBank;
    if (bank !== null) {
      await this.connect(bank);
    }
  }

  dismissOutcome(): void {
    this.outcome = null;
    this.outcomeBankName = '';
    this.failedRefreshId = null;
  }

  private async runConsent(session: number, bank: Bank): Promise<ConsentOutcome> {
    try {
      const link = await this.http.post<BankConsentLinkDto>('/bank-connections', {
        provider: bank.provider,
        bankId: bank.id,
        redirectUri: CONSENT_REDIRECT_URI,
        client: 'mobile',
      });
      const expected = {
        connectionId: link.data.connectionId,
        state: stateOfUrl(link.data.consentUrl),
      };
      if (session !== this.session) {
        return 'cancelled';
      }
      const result = await this.browser.open(link.data.consentUrl);
      if (result.kind === 'closed' || session !== this.session) {
        return 'cancelled';
      }

      runInAction(() => {
        this.completing = true;
      });

      return await this.completeConsent(result.url, expected);
    } catch (err) {
      return readApiError(err).code === REQUIRES_TOTP_ENROLLMENT
        ? REQUIRES_TOTP_ENROLLMENT
        : 'error';
    }
  }

  /**
   * The state that comes back must be the one of the consent this app started: the connection id
   * of the link and the state in its consent URL. Another state (or another connection) is never
   * completed with this user's session.
   */
  private async completeConsent(
    returnUrl: string,
    expected: ExpectedConsent,
  ): Promise<ConsentOutcome> {
    const returned = parseConsentReturn(returnUrl);
    if (returned.kind === 'failed') {
      return 'error';
    }
    const connectionId = connectionIdOfState(returned.state);
    if (
      connectionId === null ||
      connectionId !== expected.connectionId ||
      returned.state !== expected.state
    ) {
      return 'error';
    }
    const query = new URLSearchParams({ code: returned.code, state: returned.state });
    await this.http.get(`/bank-connections/${connectionId}/complete?${query.toString()}`);

    return 'ok';
  }

  private applyConnections(session: number, dtos: BankConnectionDto[]): void {
    runInAction(() => {
      if (session !== this.session) {
        return;
      }
      this.connections = dtos.map(toRow);
      this.connectionsStatus = 'ready';
    });
  }

  private applyCatalogue(session: number, entries: BankCatalogEntryDto[]): void {
    runInAction(() => {
      if (session !== this.session) {
        return;
      }
      this.catalogue = entries.map(toBank);
      this.catalogueStatus = 'ready';
    });
  }

  private failConnections(session: number): void {
    runInAction(() => {
      if (session === this.session) {
        this.connectionsStatus = 'error';
      }
    });
  }

  private failCatalogue(session: number): void {
    runInAction(() => {
      if (session === this.session) {
        this.catalogue = [];
        this.catalogueStatus = 'error';
      }
    });
  }

  private setRefreshFailed(session: number, id: string): void {
    runInAction(() => {
      if (session === this.session) {
        this.failedRefreshId = id;
      }
    });
  }

  private stopRefreshing(session: number, id: string): void {
    runInAction(() => {
      if (session === this.session) {
        this.refreshingIds = this.refreshingIds.filter((refreshingId) => refreshingId !== id);
      }
    });
  }
}

interface ExpectedConsent {
  readonly connectionId: string;
  readonly state: string | null;
}

function stateOfUrl(consentUrl: string): string | null {
  try {
    return new URL(consentUrl).searchParams.get('state');
  } catch {
    return null;
  }
}

function toRow(dto: BankConnectionDto): BankConnectionRow {
  return {
    id: dto.id,
    name: bankDisplayName(dto.bankId),
    bankId: dto.bankId,
    provider: dto.provider,
    status: dto.status,
    expiresAt: dto.expiresAt === null ? null : new Date(dto.expiresAt),
  };
}

function toBank(entry: BankCatalogEntryDto): Bank {
  return { id: entry.bankId, name: entry.name, provider: entry.provider };
}
