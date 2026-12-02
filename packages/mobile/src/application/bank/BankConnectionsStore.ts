import { makeAutoObservable, runInAction } from 'mobx';
import { bankDisplayName } from '@power-budget/shared-app';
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
export type ConsentOutcome = 'ok' | 'error' | 'cancelled';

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
  outcome: ConsentOutcome | null = null;

  constructor(
    private readonly http: BankHttp,
    private readonly browser: ConsentBrowser,
  ) {
    makeAutoObservable<BankConnectionsStore, 'http' | 'browser'>(this, {
      http: false,
      browser: false,
    });
  }

  async loadConnections(): Promise<void> {
    this.connectionsStatus = 'loading';
    try {
      const res = await this.http.get<BankConnectionDto[]>('/bank-connections');
      this.applyConnections(res.data);
    } catch {
      this.setConnectionsStatus('error');
    }
  }

  async loadCatalogue(): Promise<void> {
    this.catalogueStatus = 'loading';
    try {
      const res = await this.http.get<BankCatalogEntryDto[]>('/bank-connections/catalogue');
      this.applyCatalogue(res.data);
    } catch {
      this.setCatalogueStatus('error');
    }
  }

  /**
   * Connects a bank: asks the API for a consent page, opens it in the system browser and, when the
   * web callback page sends the app back, completes the consent with the app's own session. The
   * result lands in `outcome`; on success the connection list is reloaded.
   */
  async connect(bank: Bank): Promise<void> {
    this.connecting = true;
    this.outcome = null;
    const outcome = await this.runConsent(bank);
    runInAction(() => {
      this.outcome = outcome;
      this.connecting = false;
    });
    if (outcome === 'ok') {
      await this.loadConnections();
    }
  }

  dismissOutcome(): void {
    this.outcome = null;
  }

  private async runConsent(bank: Bank): Promise<ConsentOutcome> {
    try {
      const link = await this.http.post<BankConsentLinkDto>('/bank-connections', {
        provider: bank.provider,
        bankId: bank.id,
        redirectUri: CONSENT_REDIRECT_URI,
        client: 'mobile',
      });
      const result = await this.browser.open(link.data.consentUrl);
      if (result.kind === 'closed') {
        return 'cancelled';
      }

      return await this.completeConsent(result.url);
    } catch {
      return 'error';
    }
  }

  private async completeConsent(returnUrl: string): Promise<ConsentOutcome> {
    const returned = parseConsentReturn(returnUrl);
    if (returned.kind === 'failed') {
      return 'error';
    }
    const connectionId = connectionIdOfState(returned.state);
    if (connectionId === null) {
      return 'error';
    }
    const query = new URLSearchParams({ code: returned.code, state: returned.state });
    await this.http.get(`/bank-connections/${connectionId}/complete?${query.toString()}`);

    return 'ok';
  }

  private applyConnections(dtos: BankConnectionDto[]): void {
    runInAction(() => {
      this.connections = dtos.map(toRow);
      this.connectionsStatus = 'ready';
    });
  }

  private applyCatalogue(entries: BankCatalogEntryDto[]): void {
    runInAction(() => {
      this.catalogue = entries.map(toBank);
      this.catalogueStatus = 'ready';
    });
  }

  private setConnectionsStatus(status: LoadStatus): void {
    runInAction(() => {
      this.connectionsStatus = status;
    });
  }

  private setCatalogueStatus(status: LoadStatus): void {
    runInAction(() => {
      this.catalogueStatus = status;
    });
  }
}

function toRow(dto: BankConnectionDto): BankConnectionRow {
  return {
    id: dto.id,
    name: bankDisplayName(dto.bankId),
    status: dto.status,
    expiresAt: dto.expiresAt === null ? null : new Date(dto.expiresAt),
  };
}

function toBank(entry: BankCatalogEntryDto): Bank {
  return { id: entry.bankId, name: entry.name, provider: entry.provider };
}
