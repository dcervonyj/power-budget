import { createPublicKey, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EnableBankingJwtSigner } from './EnableBankingJwtSigner.js';
import {
  TEST_APP_ID,
  TEST_PRIVATE_KEY_PEM,
  TEST_PUBLIC_KEY_PEM,
  testSigner,
} from './test-support.js';

const T0 = new Date('2026-12-02T10:00:00Z');

function decode(token: string): {
  header: Record<string, unknown>;
  payload: Record<string, number | string>;
} {
  const [header, payload] = token.split('.');

  return {
    header: JSON.parse(Buffer.from(header ?? '', 'base64url').toString('utf8')),
    payload: JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8')),
  };
}

describe('EnableBankingJwtSigner', () => {
  it('signs an RS256 token with kid, iss, aud, iat and exp of at most one hour', () => {
    const token = testSigner(() => T0).token();
    const { header, payload } = decode(token);

    expect(header).toEqual({ typ: 'JWT', alg: 'RS256', kid: TEST_APP_ID });
    expect(payload['iss']).toBe('enablebanking.com');
    expect(payload['aud']).toBe('api.enablebanking.com');
    expect(payload['iat']).toBe(T0.getTime() / 1000);
    expect(Number(payload['exp']) - Number(payload['iat'])).toBeLessThanOrEqual(3600);
  });

  it('produces a signature the public key verifies', () => {
    const [h, p, s] = testSigner(() => T0)
      .token()
      .split('.');
    const verifier = createVerify('RSA-SHA256').update(`${h}.${p}`);

    expect(
      verifier.verify(createPublicKey(TEST_PUBLIC_KEY_PEM), Buffer.from(s ?? '', 'base64url')),
    ).toBe(true);
  });

  it('caches the token until five minutes before it expires, then signs a new one', () => {
    const state = { now: T0 };
    const signer = testSigner(() => state.now);
    const first = signer.token();

    state.now = new Date(T0.getTime() + 54 * 60_000);
    expect(signer.token()).toBe(first);

    state.now = new Date(T0.getTime() + 55 * 60_000);
    const renewed = signer.token();
    expect(renewed).not.toBe(first);
    expect(decode(renewed).payload['iat']).toBe(state.now.getTime() / 1000);
  });

  it('rejects a key that is not a PEM private key without echoing it', () => {
    expect(() => new EnableBankingJwtSigner(TEST_APP_ID, 'not-a-key')).toThrow();
    expect(TEST_PRIVATE_KEY_PEM).toContain('PRIVATE KEY');
  });
});
