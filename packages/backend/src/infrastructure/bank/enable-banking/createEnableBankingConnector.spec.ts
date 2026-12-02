import { mkdtempSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EncryptedString } from '@power-budget/core';
import { describe, expect, it } from 'vitest';
import { testExponentSource } from './test-support.js';
import { createEnableBankingConnector } from './createEnableBankingConnector.js';

const encryption = { encrypt: async () => EncryptedString.of('enc:x'), decrypt: async () => '' };

describe('createEnableBankingConnector', () => {
  it('is null without an app id or without a key path', () => {
    expect(
      createEnableBankingConnector(
        { enableBankingAppId: null, enableBankingPrivateKeyPath: null },
        encryption,
        's',
        testExponentSource(),
      ),
    ).toBeNull();
    expect(
      createEnableBankingConnector(
        { enableBankingAppId: 'app', enableBankingPrivateKeyPath: null },
        encryption,
        's',
        testExponentSource(),
      ),
    ).toBeNull();
  });

  it('is the enable_banking connector when configured', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bnk004-'));
    const keyPath = join(dir, 'k.pem');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));

    const connector = createEnableBankingConnector(
      { enableBankingAppId: 'app', enableBankingPrivateKeyPath: keyPath },
      encryption,
      's',
      testExponentSource(),
    );

    expect(connector?.provider).toBe('enable_banking');
  });
});
