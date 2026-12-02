/**
 * Enable Banking response shapes (checked against the SPK-001 live responses). Every field the
 * API returns is kept, including the ones the sync does not use today: Wise `entry_reference`
 * is not unique and SYNC-002 needs `transaction_id`, dates and amounts to build a safe key.
 */

export interface EbAuthMethod {
  readonly name?: string | null;
  readonly title?: string | null;
  readonly psu_type: string;
  readonly approach: string;
  readonly hidden_method: boolean;
}

export interface EbAspsp {
  readonly name: string;
  readonly country: string;
  readonly logo?: string | null;
  readonly psu_types: readonly string[];
  readonly auth_methods: readonly EbAuthMethod[];
  readonly maximum_consent_validity?: number | null;
  readonly beta?: boolean | null;
  readonly required_psu_headers?: readonly string[] | null;
}

export interface EbAspspsResponse {
  readonly aspsps: readonly EbAspsp[];
}

export interface EbAuthRequest {
  readonly access: { readonly valid_until: string };
  readonly aspsp: { readonly name: string; readonly country: string };
  readonly state: string;
  readonly redirect_url: string;
  readonly psu_type?: 'personal' | 'business';
  readonly language?: string;
}

export interface EbAuthResponse {
  readonly url: string;
  readonly authorization_id: string;
  readonly psu_id_hash?: string | null;
}

export interface EbAccountId {
  readonly iban: string | null;
  readonly other: unknown;
}

export interface EbAccountIdentification {
  readonly identification: string;
  readonly scheme_name: string;
  readonly issuer: string | null;
}

export interface EbAccountServicer {
  readonly bic_fi: string | null;
  readonly clearing_system_member_id: unknown;
  readonly name: string | null;
}

export interface EbAccount {
  readonly account_id: EbAccountId | null;
  readonly all_account_ids: readonly EbAccountIdentification[] | null;
  readonly account_servicer: EbAccountServicer | null;
  readonly name: string | null;
  readonly details: string | null;
  readonly usage: string | null;
  readonly cash_account_type: string | null;
  readonly product: string | null;
  readonly currency: string | null;
  readonly psu_status: string | null;
  readonly credit_limit: unknown;
  readonly legal_age: boolean | null;
  readonly postal_address: unknown;
  readonly uid: string;
  readonly identification_hash: string;
  readonly identification_hashes: readonly string[];
}

export interface EbSession {
  readonly session_id: string;
  readonly accounts: readonly EbAccount[];
  readonly aspsp: { readonly name: string; readonly country: string };
  readonly psu_type: string;
  readonly access: {
    readonly accounts: unknown;
    readonly balances: boolean | null;
    readonly transactions: boolean | null;
    readonly valid_until: string;
  };
  readonly status?: string | null;
}

export interface EbAmount {
  readonly currency: string;
  readonly amount: string;
}

export interface EbBalance {
  readonly name: string;
  readonly balance_amount: EbAmount;
  readonly balance_type: string;
  readonly last_change_date_time: string | null;
  readonly reference_date: string | null;
  readonly last_committed_transaction: string | null;
}

export interface EbBalancesResponse {
  readonly balances: readonly EbBalance[];
}

export interface EbParty {
  readonly name: string | null;
  readonly postal_address: unknown;
  readonly organisation_id: unknown;
  readonly private_id: unknown;
  readonly contact_details: unknown;
}

export interface EbBankTransactionCode {
  readonly description: string | null;
  readonly code: string | null;
  readonly sub_code: string | null;
}

export type EbTransactionStatus = 'BOOK' | 'PDNG' | 'HOLD' | 'OTHR' | 'CNCL' | 'SCHD' | 'RJCT';

export interface EbTransaction {
  readonly entry_reference: string | null;
  readonly transaction_id: string | null;
  readonly merchant_category_code: string | null;
  readonly transaction_amount: EbAmount;
  readonly creditor: EbParty | null;
  readonly creditor_account: EbAccountId | null;
  readonly creditor_agent: unknown;
  readonly debtor: EbParty | null;
  readonly debtor_account: EbAccountId | null;
  readonly debtor_agent: unknown;
  readonly bank_transaction_code: EbBankTransactionCode | null;
  readonly credit_debit_indicator: 'CRDT' | 'DBIT';
  readonly status: EbTransactionStatus;
  readonly booking_date: string | null;
  readonly value_date: string | null;
  readonly transaction_date: string | null;
  readonly balance_after_transaction: EbAmount | null;
  readonly reference_number: string | null;
  readonly reference_number_schema: string | null;
  readonly remittance_information: readonly string[] | null;
  readonly debtor_account_additional_identification: unknown;
  readonly creditor_account_additional_identification: unknown;
  readonly exchange_rate: unknown;
  readonly note: string | null;
}

export interface EbTransactionsPage {
  readonly transactions: readonly EbTransaction[];
  readonly continuation_key?: string | null;
}

export type EbTransactionsStrategy = 'default' | 'longest';

export interface EbTransactionsQuery {
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly status?: EbTransactionStatus;
  readonly strategy?: EbTransactionsStrategy;
}

export interface EbApplication {
  readonly [key: string]: unknown;
  readonly name?: string;
  readonly kid?: string;
  readonly environment?: string;
}
