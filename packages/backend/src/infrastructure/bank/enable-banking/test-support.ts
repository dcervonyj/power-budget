import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CurrencyExponentSource } from './CurrencyExponents.js';
import { EnableBankingJwtSigner } from './EnableBankingJwtSigner.js';

/** The `currencies` table as the tests see it: ISO 4217 minor-unit exponents. */
export const TEST_EXPONENTS: ReadonlyMap<string, number> = new Map([
  ['PLN', 2],
  ['EUR', 2],
  ['GBP', 2],
  ['THB', 2],
  ['USD', 2],
  ['JPY', 0],
  ['KWD', 3],
]);

export function testExponentSource(
  exponents: ReadonlyMap<string, number> = TEST_EXPONENTS,
): CurrencyExponentSource {
  return { load: async () => exponents };
}

export const TEST_APP_ID = '00000000-0000-4000-8000-000000000001';

const KEYS = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

export const TEST_PRIVATE_KEY_PEM = KEYS.privateKey;
export const TEST_PUBLIC_KEY_PEM = KEYS.publicKey;

export function testSigner(clock?: () => Date): EnableBankingJwtSigner {
  return new EnableBankingJwtSigner(TEST_APP_ID, TEST_PRIVATE_KEY_PEM, clock);
}

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
}

export function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A fixture read as a caller-chosen type: JSON.parse is untyped, so no assertion is needed. */
export function fixtureAs<T>(name: string): T {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
}
