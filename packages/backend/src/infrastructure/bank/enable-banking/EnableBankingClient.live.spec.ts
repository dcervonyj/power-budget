import { describe, expect, it } from 'vitest';
import { createEnableBankingClient } from './createEnableBankingClient.js';

/**
 * Live JWT check (BNK-001 AC2). Skipped unless EB_LIVE_CHECK=1 with EB_LIVE_APP_ID /
 * EB_LIVE_KEY_PATH (falling back to EB_APP_ID / EB_PRIVATE_KEY_PATH) set, so it runs unchanged
 * against a sandbox app once one is registered. Read-only: GET /aspsps?country=PL against the production
 * restricted app (no sandbox app exists). Prints only the HTTP status.
 */
const enabled = process.env['EB_LIVE_CHECK'] === '1';

describe.skipIf(!enabled)('Enable Banking live JWT check', () => {
  it('GET /aspsps?country=PL answers 200 with a locally signed JWT', async () => {
    const statuses: string[] = [];
    const client = createEnableBankingClient(
      {
        enableBankingAppId: process.env['EB_LIVE_APP_ID'] ?? process.env['EB_APP_ID'] ?? null,
        enableBankingPrivateKeyPath:
          process.env['EB_LIVE_KEY_PATH'] ?? process.env['EB_PRIVATE_KEY_PATH'] ?? null,
      },
      {
        debug: (m) => statuses.push(JSON.stringify(m)),
        warn: (m) => statuses.push(JSON.stringify(m)),
      },
    );
    expect(client).not.toBeNull();

    const aspsps = await client?.listAspsps('PL');

    process.stdout.write(`EB_LIVE_STATUS ${statuses.join(' | ')}\n`);
    expect(aspsps?.length).toBeGreaterThan(0);
  });
});
