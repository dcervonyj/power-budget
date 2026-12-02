import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EnableBankingClient } from './EnableBankingClient.js';
import { createEnableBankingClient } from './createEnableBankingClient.js';
import { TEST_APP_ID, TEST_PRIVATE_KEY_PEM } from './test-support.js';

describe('createEnableBankingClient', () => {
  it('returns null unless both the app id and the key path are set', () => {
    expect(
      createEnableBankingClient({ enableBankingAppId: null, enableBankingPrivateKeyPath: null }),
    ).toBeNull();
    expect(
      createEnableBankingClient({
        enableBankingAppId: TEST_APP_ID,
        enableBankingPrivateKeyPath: null,
      }),
    ).toBeNull();
    expect(
      createEnableBankingClient({ enableBankingAppId: null, enableBankingPrivateKeyPath: '/x' }),
    ).toBeNull();
  });

  it('builds a client from the key file', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'eb-key-')), 'key.pem');
    writeFileSync(path, TEST_PRIVATE_KEY_PEM);

    const client = createEnableBankingClient({
      enableBankingAppId: TEST_APP_ID,
      enableBankingPrivateKeyPath: path,
    });

    expect(client).toBeInstanceOf(EnableBankingClient);
  });
});
