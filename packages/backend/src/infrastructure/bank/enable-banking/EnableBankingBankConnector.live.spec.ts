import { BankConnectionId, UserId } from '@power-budget/core';
import { describe, expect, it } from 'vitest';
import type { Encryption } from '../../../domain/auth/ports.js';
import { testExponentSource } from './test-support.js';
import { createEnableBankingConnector } from './createEnableBankingConnector.js';

/**
 * Live connector check (BNK-004 AC3). Skipped unless EB_LIVE_CHECK=1 with EB_LIVE_APP_ID and
 * EB_LIVE_KEY_PATH (or EB_APP_ID and EB_PRIVATE_KEY_PATH) set. Runs against the production restricted app (no sandbox app exists):
 * the catalogue fetch and `initiateConsent` only; the full connect -> complete -> fetch loop is a
 * manual check in BNK-005. `initiateConsent` only creates an authorisation URL: nothing is
 * consented until a person opens it. Prints no secret and no URL.
 */
const enabled = process.env['EB_LIVE_CHECK'] === '1';

/** Never used: the live spec stops before a session exists. */
const unusedEncryption: Encryption = {
  async encrypt() {
    throw new Error('not used by the live check');
  },
  async decrypt() {
    throw new Error('not used by the live check');
  },
};

describe.skipIf(!enabled)('EnableBankingBankConnector live check', () => {
  const connector = createEnableBankingConnector(
    {
      enableBankingAppId: process.env['EB_LIVE_APP_ID'] ?? process.env['EB_APP_ID'] ?? null,
      enableBankingPrivateKeyPath:
        process.env['EB_LIVE_KEY_PATH'] ?? process.env['EB_PRIVATE_KEY_PATH'] ?? null,
    },
    unusedEncryption,
    'live-check-state-secret',
    testExponentSource(),
  );

  it('catalogue holds the PKO BP and Wise allow-list; initiateConsent returns a redirect URL', async () => {
    expect(connector).not.toBeNull();

    const poland = (await connector?.listSupportedBanks('PL')) ?? [];
    const pko = poland.find((bank) => bank.name === 'PKO Bank Polski');
    const belgium = (await connector?.listSupportedBanks('BE')) ?? [];
    const wise = [...poland, ...belgium].find((bank) => bank.name === 'Wise');

    expect(pko).toBeDefined();
    expect(wise).toBeDefined();

    const consent = await connector?.initiateConsent({
      connectionId: BankConnectionId.of('00000000-0000-7000-8000-000000000001'),
      userId: UserId.of('00000000-0000-7000-8000-0000000000aa'),
      bankId: pko?.bankId ?? '',
      redirectUri: process.env['EB_LIVE_REDIRECT_URI'] ?? 'https://localhost:8765/eb-callback',
      historyDays: 90,
    });

    expect(consent?.consentUrl).toMatch(/^https:\/\//);
    expect(consent?.externalConsentRef.length).toBeGreaterThan(0);
  });
});
