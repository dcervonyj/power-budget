import { describe, expect, it } from 'vitest';
import { redactSecrets } from './redact.js';
import { TEST_PRIVATE_KEY_PEM, testSigner } from './test-support.js';

describe('redactSecrets', () => {
  it('removes a JWT, a Bearer header, an Authorization value and a PEM key', () => {
    const jwt = testSigner().token();
    const text = [
      `token ${jwt}`,
      `Authorization: Bearer ${jwt}`,
      `{"authorization":"Basic abc123"}`,
      TEST_PRIVATE_KEY_PEM,
    ].join('\n');
    const out = redactSecrets(text);

    expect(out).not.toContain(jwt);
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('BEGIN');
    expect(out).not.toContain(TEST_PRIVATE_KEY_PEM.split('\n')[1] ?? 'x');
  });

  it('leaves ordinary text untouched', () => {
    expect(redactSecrets('EB GET /aspsps -> 200')).toBe('EB GET /aspsps -> 200');
  });
});
