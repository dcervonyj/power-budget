import { readFileSync } from 'node:fs';
import {
  EnableBankingClient,
  ENABLE_BANKING_BASE_URL,
  type EnableBankingLogger,
} from './EnableBankingClient.js';
import { EnableBankingJwtSigner } from './EnableBankingJwtSigner.js';

export interface EnableBankingCredentials {
  readonly enableBankingAppId: string | null;
  readonly enableBankingPrivateKeyPath: string | null;
}

/**
 * Builds the client only when both `EB_APP_ID` and `EB_PRIVATE_KEY_PATH` are set; without them
 * the app still boots and this returns null. The key file is read here, once, and never logged.
 */
export function createEnableBankingClient(
  config: EnableBankingCredentials,
  logger?: EnableBankingLogger,
): EnableBankingClient | null {
  if (config.enableBankingAppId === null || config.enableBankingPrivateKeyPath === null) {
    return null;
  }
  const pem = readFileSync(config.enableBankingPrivateKeyPath, 'utf8');
  const signer = new EnableBankingJwtSigner(config.enableBankingAppId, pem);

  return new EnableBankingClient({ signer, baseUrl: ENABLE_BANKING_BASE_URL, logger });
}
