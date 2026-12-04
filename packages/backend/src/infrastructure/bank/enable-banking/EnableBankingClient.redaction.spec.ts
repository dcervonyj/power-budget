import { describe, expect, it } from 'vitest';
import { EnableBankingClient, type EnableBankingLogger } from './EnableBankingClient.js';
import { jsonResponse, TEST_PRIVATE_KEY_PEM, testSigner } from './test-support.js';

describe('EnableBankingClient logging', () => {
  it('never lets the JWT, the private key or the Authorization header reach the logs', async () => {
    const signer = testSigner();
    const jwt = signer.token();
    const lines: string[] = [];
    const logger: EnableBankingLogger = {
      debug: (entry) => lines.push(JSON.stringify(entry)),
      warn: (entry) => lines.push(JSON.stringify(entry)),
    };
    const pemBody = TEST_PRIVATE_KEY_PEM.split('\n')[1] ?? 'missing';
    const echo = {
      error: `Authorization: Bearer ${jwt}`,
      message: `${jwt} ${TEST_PRIVATE_KEY_PEM}`,
    };
    const responses = [
      jsonResponse({ aspsps: [] }),
      jsonResponse(echo, 400),
      jsonResponse(echo, 500),
    ];
    const fetchFn = async (): Promise<Response> => {
      const next = responses.shift();
      if (next === undefined) {
        throw new TypeError(`connect failed, Authorization: Bearer ${jwt}`);
      }

      return next;
    };
    const client = new EnableBankingClient({ signer, fetchFn, logger });

    await client.listAspsps('PL');
    await client.getApplication().catch(() => undefined);
    await client.getApplication().catch(() => undefined);
    await client.getApplication().catch(() => undefined);

    const logged = lines.join('\n');
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(logged).not.toContain(jwt);
    expect(logged).not.toContain(pemBody);
    expect(logged).not.toContain('PRIVATE KEY');
    expect(logged.toLowerCase()).not.toContain('authorization');
    expect(logged.toLowerCase()).not.toContain('bearer');
  });

  it('keeps the JWT out of the thrown domain errors', async () => {
    const signer = testSigner();
    const jwt = signer.token();
    const fetchFn = async (): Promise<Response> => jsonResponse({ error: jwt, message: jwt }, 400);
    const client = new EnableBankingClient({ signer, fetchFn });

    const error = await client.getApplication().catch((e: unknown) => e);

    expect(String(error)).not.toContain(jwt);
    expect(JSON.stringify(error)).not.toContain(jwt);
  });
});
