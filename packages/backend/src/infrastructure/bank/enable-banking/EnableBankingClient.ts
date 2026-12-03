import { BankProviderDataError, BankTransientError } from '../../../domain/bank/errors.js';
import { parseRetryAfter } from '../retry-after.js';
import type {
  EbAccount,
  EbApplication,
  EbAspsp,
  EbAspspsResponse,
  EbAuthRequest,
  EbAuthResponse,
  EbBalance,
  EbBalancesResponse,
  EbSession,
  EbTransaction,
  EbTransactionsPage,
  EbTransactionsQuery,
} from './EnableBankingDtos.js';
import { mapEnableBankingError, type EnableBankingErrorBody } from './EnableBankingErrors.js';
import { EnableBankingJwtSigner } from './EnableBankingJwtSigner.js';
import { buildPsuHeaders, type EnableBankingPsuContext } from './EnableBankingPsuHeaders.js';
import type { LogEvent } from '../../../domain/observability/log-events.js';
import { errorType as errorKind } from '../../../domain/observability/error-types.js';
import { redactSecrets } from './redact.js';

export const ENABLE_BANKING_BASE_URL = 'https://api.enablebanking.com';
const REQUEST_TIMEOUT_MS = 30_000;
/** Longest history seen was 70 pages for all 8 Wise accounts (39 for one); this only stops a loop. */
const MAX_TRANSACTION_PAGES = 500;

export interface EnableBankingLogger {
  debug(entry: LogEvent): void;
  warn(entry: LogEvent): void;
}

export interface EnableBankingClientOptions {
  readonly signer: EnableBankingJwtSigner;
  readonly baseUrl?: string;
  readonly fetchFn?: typeof globalThis.fetch;
  readonly logger?: EnableBankingLogger;
  readonly now?: () => Date;
}

/** What the call needs to inject PSU headers: the ASPSP's `required_psu_headers` and the context. */
export interface EnableBankingPsu {
  readonly required: readonly string[];
  readonly context?: EnableBankingPsuContext;
}

interface RequestSpec {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  readonly psu?: EnableBankingPsu;
}

/**
 * Typed Enable Banking REST client. Failures surface as the domain errors of
 * plan-banking.md §1.9; neither the JWT, the key nor the response body is logged.
 */
export interface TransactionPaging {
  readonly beforePage?: () => Promise<boolean>;
  readonly resumeKey?: string;
  /** Key to resume at when `beforePage` stopped the fetch, null when all pages were read. */
  readonly onResumeKey?: (key: string | null) => void;
}

export class EnableBankingClient {
  private readonly signer: EnableBankingJwtSigner;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly logger: EnableBankingLogger | null;
  private readonly now: () => Date;

  constructor(options: EnableBankingClientOptions) {
    this.signer = options.signer;
    this.baseUrl = options.baseUrl ?? ENABLE_BANKING_BASE_URL;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.logger = options.logger ?? null;
    this.now = options.now ?? (() => new Date());
  }

  /** `GET /application`: the calling application (a cheap read-only credential check). */
  getApplication(): Promise<EbApplication> {
    return this.request({ method: 'GET', path: '/application' });
  }

  async listAspsps(country?: string): Promise<readonly EbAspsp[]> {
    const response = await this.request<EbAspspsResponse>({
      method: 'GET',
      path: '/aspsps',
      query: { country },
    });

    return response.aspsps;
  }

  startAuth(input: EbAuthRequest): Promise<EbAuthResponse> {
    return this.request({ method: 'POST', path: '/auth', body: input });
  }

  createSession(authorizationCode: string): Promise<EbSession> {
    return this.request({ method: 'POST', path: '/sessions', body: { code: authorizationCode } });
  }

  getSession(sessionId: string): Promise<EbSession> {
    return this.request({ method: 'GET', path: `/sessions/${encodeURIComponent(sessionId)}` });
  }

  /** `DELETE /sessions/{id}`: closes the session and asks the bank to end the consent. */
  async deleteSession(sessionId: string): Promise<void> {
    await this.call({
      method: 'DELETE',
      path: `/sessions/${encodeURIComponent(sessionId)}`,
    });
  }

  getAccountDetails(accountUid: string, psu?: EnableBankingPsu): Promise<EbAccount> {
    return this.request({ method: 'GET', path: accountPath(accountUid, 'details'), psu });
  }

  async getBalances(accountUid: string, psu?: EnableBankingPsu): Promise<readonly EbBalance[]> {
    const response = await this.request<EbBalancesResponse>({
      method: 'GET',
      path: accountPath(accountUid, 'balances'),
      psu,
    });

    return response.balances;
  }

  /** One page; pass the previous page's `continuation_key` to get the next one. */
  getTransactionsPage(
    accountUid: string,
    query: EbTransactionsQuery,
    continuationKey?: string,
    psu?: EnableBankingPsu,
  ): Promise<EbTransactionsPage> {
    return this.request({
      method: 'GET',
      path: accountPath(accountUid, 'transactions'),
      query: {
        date_from: query.dateFrom,
        date_to: query.dateTo,
        transaction_status: query.status,
        strategy: query.strategy,
        continuation_key: continuationKey,
      },
      psu,
    });
  }

  /** Every page, following `continuation_key` until it is empty or `beforePage` says stop. */
  async getTransactions(
    accountUid: string,
    query: EbTransactionsQuery,
    psu?: EnableBankingPsu,
    paging: TransactionPaging = {},
  ): Promise<readonly EbTransaction[]> {
    const rows: EbTransaction[] = [];
    const seenKeys = new Set<string>();
    let key: string | undefined = paging.resumeKey;
    for (let page = 0; page < MAX_TRANSACTION_PAGES; page += 1) {
      if (paging.beforePage !== undefined && !(await paging.beforePage())) {
        // Out of budget before this page: tell where to continue (nothing if it is page one).
        paging.onResumeKey?.(key ?? null);

        return rows;
      }
      const response = await this.getTransactionsPage(accountUid, query, key, psu);
      rows.push(...response.transactions);
      const next = response.continuation_key ?? undefined;
      if (next === undefined || next === '') {
        paging.onResumeKey?.(null);

        return rows;
      }
      if (seenKeys.has(next)) {
        throw new BankProviderDataError('continuation_key repeated');
      }
      seenKeys.add(next);
      key = next;
    }
    throw new BankProviderDataError('too many transaction pages');
  }

  private async request<T>(spec: RequestSpec): Promise<T> {
    const response = await this.call(spec);

    return response.json();
  }

  /** Sends the call and returns the successful response; a failure throws the domain error. */
  private async call(spec: RequestSpec): Promise<Response> {
    const headers = {
      Authorization: `Bearer ${this.signer.token()}`,
      Accept: 'application/json',
      ...(spec.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...buildPsuHeaders(spec.psu?.required ?? [], spec.psu?.context),
    };
    const label = `EB ${spec.method} ${spec.path}`;
    const response = await this.send(spec, headers, label);
    if (!response.ok) {
      throw await this.failure(response, label);
    }
    this.logger?.debug({
      event: 'eb_request',
      route: redactSecrets(label),
      statusCode: response.status,
    });

    return response;
  }

  private async send(
    spec: RequestSpec,
    headers: Record<string, string>,
    label: string,
  ): Promise<Response> {
    try {
      return await this.fetchFn(this.url(spec), {
        method: spec.method,
        headers,
        body: spec.body === undefined ? undefined : JSON.stringify(spec.body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown';
      this.logger?.warn({
        event: 'eb_request_failed',
        route: redactSecrets(label),
        errType: errorKind(error),
      });

      throw new BankTransientError(`network ${reason}`);
    }
  }

  private async failure(response: Response, label: string): Promise<Error> {
    const errorCode = await this.errorCodeOf(response);
    const retryAfter = parseRetryAfter(response.headers.get('Retry-After'), this.now());
    this.logger?.warn({
      event: 'eb_request_failed',
      route: redactSecrets(label),
      statusCode: response.status,
    });

    return mapEnableBankingError(response.status, errorCode, retryAfter);
  }

  private async errorCodeOf(response: Response): Promise<string | null> {
    try {
      const body: EnableBankingErrorBody = await response.json();

      return typeof body.error === 'string' && /^[A-Z_]{3,64}$/.test(body.error)
        ? body.error
        : null;
    } catch {
      return null;
    }
  }

  private url(spec: RequestSpec): string {
    const url = new URL(`${this.baseUrl}${spec.path}`);
    for (const [name, value] of Object.entries(spec.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(name, value);
      }
    }

    return url.toString();
  }
}

function accountPath(accountUid: string, leaf: 'details' | 'balances' | 'transactions'): string {
  return `/accounts/${encodeURIComponent(accountUid)}/${leaf}`;
}
