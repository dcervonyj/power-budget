import { createHash } from 'node:crypto';
import { EncryptedString, type BankConnectionId, type UserId } from '@power-budget/core';
import type { Encryption } from '../../../domain/auth/ports.js';
import type {
  BankCatalogEntry,
  BankConsentStatusReport,
  BankId,
  BankProvider,
  CountryCode,
  PsuContext,
  RawBalance,
  RawBankAccount,
  RawTransaction,
} from '../../../domain/bank/entities.js';
import {
  BankConsentEndedError,
  BankConsentFlowError,
  BankProviderDataError,
} from '../../../domain/bank/errors.js';
import type {
  BankConnector,
  FetchBalancesInput,
  FetchTransactionsInput,
  RequestGate,
} from '../../../domain/bank/ports.js';
import { CONNECTION_WIDE_REQUEST } from '../../../domain/bank/ports.js';
import type { EbAspsp, EbSession } from './EnableBankingDtos.js';
import type { EnableBankingClient, EnableBankingPsu } from './EnableBankingClient.js';
import { EnableBankingConsentState } from './EnableBankingConsentState.js';
import type { CurrencyExponentSource } from './CurrencyExponents.js';
import {
  mapAccount,
  mapAspsp,
  mapBalance,
  mapSessionStatus,
  mapTransaction,
  pickBalance,
} from './EnableBankingMappers.js';

/** The banks the app offers (BNK-004 D1), by the exact ASPSP name and country SPK-001 recorded.
 * Wise is not here: it is connected through the `wise_personal` provider (BNK-005). */
const ALLOW_LIST: readonly { readonly name: string; readonly country: string }[] = [
  { name: 'PKO Bank Polski', country: 'PL' },
];

/** The shortest consent PSD2 allows, used when an ASPSP states no `maximum_consent_validity`. */
const DEFAULT_CONSENT_SECONDS = 90 * 24 * 60 * 60;
const CONSENT_VERSION = 1;

/** What is kept, encrypted, as the connection's consent token. */
interface ConsentPayload {
  readonly v: typeof CONSENT_VERSION;
  readonly sessionId: string;
  readonly aspsp: { readonly name: string; readonly country: string };
  /** Null when the catalogue could not be read at consent time; resolved lazily on first use. */
  readonly requiredPsuHeaders: readonly string[] | null;
}

export class EnableBankingBankConnector implements BankConnector {
  readonly provider: BankProvider = 'enable_banking';

  private readonly state: EnableBankingConsentState;

  constructor(
    private readonly client: EnableBankingClient,
    private readonly encryption: Encryption,
    stateSecret: string,
    private readonly exponentSource: CurrencyExponentSource,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.state = new EnableBankingConsentState(stateSecret);
  }

  async listSupportedBanks(country: CountryCode): Promise<BankCatalogEntry[]> {
    const aspsps = await this.client.listAspsps(country);

    return aspsps.filter((aspsp) => this.isOffered(aspsp)).map(mapAspsp);
  }

  async initiateConsent(input: {
    connectionId: BankConnectionId;
    userId: UserId;
    bankId: BankId;
    redirectUri: string;
    client?: 'web' | 'mobile';
    historyDays: number;
  }): Promise<{ consentUrl: string; externalConsentRef: string }> {
    const aspsp = await this.findOffered(input.bankId);
    const state = this.state.issue(input.connectionId, input.client);
    const auth = await this.client.startAuth({
      access: { valid_until: this.validUntil(aspsp) },
      aspsp: { name: aspsp.name, country: aspsp.country },
      state,
      redirect_url: input.redirectUri,
      psu_type: 'personal',
    });

    return { consentUrl: auth.url, externalConsentRef: state };
  }

  async completeConsent(input: {
    externalConsentRef: string;
    callbackPayload: Record<string, string>;
    bankId?: BankId;
  }): Promise<{ consentToken: EncryptedString; expiresAt: Date | null }> {
    const { code, state } = input.callbackPayload;
    if (!code || !state || !this.isStateOfThisConsent(state, input.externalConsentRef)) {
      throw new BankConsentFlowError('invalid_callback');
    }
    const session = await this.client.createSession(code);
    if (input.bankId !== undefined && !this.isBankOfSession(session, input.bankId)) {
      // A session of another bank (a foreign code paired with this state) is never attached.
      await this.endQuietly(session.session_id);
      throw new BankConsentFlowError('bank_mismatch');
    }
    // The authorization code is single-use: the session must be kept even when the catalogue is down.
    const payload: ConsentPayload = {
      v: CONSENT_VERSION,
      sessionId: session.session_id,
      aspsp: { name: session.aspsp.name, country: session.aspsp.country },
      requiredPsuHeaders: await this.tryRequiredHeaders(session.aspsp),
    };

    return {
      consentToken: await this.encryption.encrypt(JSON.stringify(payload)),
      expiresAt: this.validUntilOf(session),
    };
  }

  async listAccounts(
    _connectionId: BankConnectionId,
    consent: EncryptedString,
    psu: PsuContext | null = null,
    gate?: RequestGate,
  ): Promise<RawBankAccount[]> {
    const payload = await this.decodeConsent(consent);
    const exponents = await this.exponentSource.load();
    // The session lookup is a provider request about the connection: reserved like any other.
    if (gate !== undefined && !(await gate(CONNECTION_WIDE_REQUEST))) {
      return [];
    }
    const session = await this.client.getSession(payload.sessionId);
    // A session can answer 200 with an ended status: the consent is over, not the sync broken.
    this.assertConsentLive(session);
    const accounts: RawBankAccount[] = [];
    for (const account of session.accounts) {
      if (gate !== undefined && !(await gate(account.uid, 'balance'))) {
        accounts.push(mapAccount(account, null));
        continue;
      }
      const balances = await this.client.getBalances(account.uid, await this.psuOf(payload, psu));
      const balanceMinor = pickBalance(balances, account.currency ?? '', exponents);
      accounts.push(mapAccount(account, balanceMinor));
    }

    return accounts;
  }

  async fetchTransactions(input: FetchTransactionsInput): Promise<RawTransaction[]> {
    const payload = await this.decodeConsent(input.consent);
    const exponents = await this.exponentSource.load();
    const rows = await this.client.getTransactions(
      input.account.externalId,
      { dateFrom: input.dateFrom.toISOString().slice(0, 10), strategy: input.strategy },
      await this.psuOf(payload, input.psu),
      {
        beforePage: input.gate === undefined ? undefined : () => this.gateOf(input),
        resumeKey: input.resumeKey,
        onResumeKey: input.onResumeKey,
      },
    );

    // Scheduled rows are not transactions yet: drop them on the wire status, before mapping.
    const mapped: RawTransaction[] = [];
    const candidates = rows.filter((row) => row.status !== 'SCHD');
    for (const [index, row] of candidates.entries()) {
      const fingerprint = fingerprintOf(row);
      if (input.quarantined?.has(fingerprint) === true) {
        continue;
      }
      try {
        mapped.push(mapTransaction(input.account.externalId, row, exponents));
      } catch (error) {
        // One malformed row must not block the account: skip it and say so, the rest syncs.
        if (!(error instanceof BankProviderDataError) || input.onRejectedRow === undefined) {
          throw error;
        }
        input.onRejectedRow({ index, reason: error.detail, fingerprint });
      }
    }

    return mapped;
  }

  async fetchBalances(input: FetchBalancesInput): Promise<RawBalance[]> {
    const payload = await this.decodeConsent(input.consent);
    const exponents = await this.exponentSource.load();
    const balances = await this.client.getBalances(
      input.account.externalId,
      await this.psuOf(payload, input.psu),
    );

    return balances.map((balance) => mapBalance(input.account.externalId, balance, exponents));
  }

  async getConsentStatus(consent: EncryptedString): Promise<BankConsentStatusReport> {
    const payload = await this.decodeConsent(consent);
    const session = await this.client.getSession(payload.sessionId);

    return {
      status: mapSessionStatus(session, this.now()),
      validUntil: this.validUntilOf(session),
    };
  }

  async refreshConsent(): Promise<{ consentUrl: string }> {
    throw new Error('Use initiateConsent to consent again with Enable Banking');
  }

  /** Ends the session. One that has already ended counts as disconnected. */
  async disconnect(_connectionId: BankConnectionId, consent: EncryptedString): Promise<void> {
    const payload = await this.decodeConsent(consent);
    try {
      await this.client.deleteSession(payload.sessionId);
    } catch (error) {
      if (!(error instanceof BankConsentEndedError)) {
        throw error;
      }
    }
  }

  private gateOf(input: FetchTransactionsInput): Promise<boolean> {
    return input.gate === undefined ? Promise.resolve(true) : input.gate(input.account.externalId);
  }

  private assertConsentLive(session: EbSession): void {
    const status = mapSessionStatus(session, this.now());
    if (status === 'expired' || status === 'revoked' || status === 'closed') {
      throw new BankConsentEndedError(status);
    }
  }

  private isBankOfSession(session: EbSession, bankId: BankId): boolean {
    return bankId === `${session.aspsp.country}:${session.aspsp.name}`;
  }

  private async endQuietly(sessionId: string): Promise<void> {
    try {
      await this.client.deleteSession(sessionId);
    } catch {
      // The mismatch is the error to report; an unended session expires by itself.
    }
  }

  private isOffered(aspsp: EbAspsp): boolean {
    return ALLOW_LIST.some((entry) => entry.name === aspsp.name && entry.country === aspsp.country);
  }

  private async findOffered(bankId: BankId): Promise<EbAspsp> {
    const country = bankId.split(':')[0];
    const aspsps = await this.client.listAspsps(country);
    const found = aspsps.find(
      (aspsp) => this.isOffered(aspsp) && mapAspsp(aspsp).bankId === bankId,
    );
    if (found === undefined) {
      throw new BankProviderDataError('bank is not offered');
    }

    return found;
  }

  /** `now + maximum_consent_validity`, in UTC to the second (a local-time window hit a 422 on DST). */
  private validUntil(aspsp: EbAspsp): string {
    const seconds = aspsp.maximum_consent_validity ?? DEFAULT_CONSENT_SECONDS;
    const until = new Date(this.now().getTime() + seconds * 1000);

    return until.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  private validUntilOf(session: EbSession): Date {
    const until = new Date(session.access.valid_until);
    if (Number.isNaN(until.getTime())) {
      throw new BankProviderDataError('malformed valid_until');
    }

    return until;
  }

  private isStateOfThisConsent(state: string, externalConsentRef: string): boolean {
    return state === externalConsentRef && this.state.verify(state) !== null;
  }

  /** No PSU context means an unattended fetch: no headers are sent. */
  private async psuOf(
    payload: ConsentPayload,
    psu: PsuContext | null,
  ): Promise<EnableBankingPsu | undefined> {
    if (psu === null) {
      return undefined;
    }

    return {
      required: payload.requiredPsuHeaders ?? (await this.requiredHeaders(payload.aspsp)),
      context: {
        'Psu-Ip-Address': psu.ipAddress,
        'Psu-User-Agent': psu.userAgent,
        'Psu-Accept-Language': psu.acceptLanguage,
      },
    };
  }

  /** The ASPSP's required PSU headers, or null when the catalogue call fails (the session is kept). */
  private async tryRequiredHeaders(
    aspsp: ConsentPayload['aspsp'],
  ): Promise<readonly string[] | null> {
    try {
      return await this.requiredHeaders(aspsp);
    } catch {
      return null;
    }
  }

  private async requiredHeaders(aspsp: ConsentPayload['aspsp']): Promise<readonly string[]> {
    const aspsps = await this.client.listAspsps(aspsp.country);

    return requiredHeadersOf(aspsps, aspsp);
  }

  private async decodeConsent(consent: EncryptedString): Promise<ConsentPayload> {
    const parsed: unknown = JSON.parse(await this.encryption.decrypt(consent));
    if (!isConsentPayload(parsed)) {
      throw new BankProviderDataError('stored consent is malformed');
    }

    return parsed;
  }
}

function requiredHeadersOf(
  aspsps: readonly EbAspsp[],
  wanted: ConsentPayload['aspsp'],
): readonly string[] {
  const aspsp = aspsps.find((a) => a.name === wanted.name && a.country === wanted.country);

  return aspsp?.required_psu_headers ?? [];
}

function isConsentPayload(value: unknown): value is ConsentPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'v' in value &&
    value.v === CONSENT_VERSION &&
    'sessionId' in value &&
    typeof value.sessionId === 'string' &&
    'aspsp' in value &&
    isAspspRef(value.aspsp) &&
    'requiredPsuHeaders' in value &&
    (value.requiredPsuHeaders === null ||
      (Array.isArray(value.requiredPsuHeaders) &&
        value.requiredPsuHeaders.every((h: unknown) => typeof h === 'string')))
  );
}

function isAspspRef(value: unknown): value is ConsentPayload['aspsp'] {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    'country' in value &&
    typeof value.country === 'string'
  );
}

/** The identity of a raw provider row across fetches; a hash, so nothing of the row is kept. */
function fingerprintOf(row: unknown): string {
  return createHash('sha256').update(JSON.stringify(row)).digest('hex');
}
