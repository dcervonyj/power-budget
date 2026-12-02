import type { Encryption } from '../../../domain/auth/ports.js';
import type { BankConnector } from '../../../domain/bank/ports.js';
import type { CurrencyExponentSource } from './CurrencyExponents.js';
import { EnableBankingBankConnector } from './EnableBankingBankConnector.js';
import {
  createEnableBankingClient,
  type EnableBankingCredentials,
} from './createEnableBankingClient.js';

/**
 * The Enable Banking connector, or null unless both `EB_APP_ID` and `EB_PRIVATE_KEY_PATH` are
 * set; the registry then answers `BankProviderNotConfiguredError` for `enable_banking` (CLN-092).
 * `stateSecret` is a server secret the consent `state` is signed with.
 */
export function createEnableBankingConnector(
  config: EnableBankingCredentials,
  encryption: Encryption,
  stateSecret: string,
  exponentSource: CurrencyExponentSource,
): BankConnector | null {
  const client = createEnableBankingClient(config);

  return client === null
    ? null
    : new EnableBankingBankConnector(client, encryption, stateSecret, exponentSource);
}
