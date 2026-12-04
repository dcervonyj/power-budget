import { describe, expect, it } from 'vitest';
import { totpEnrollUrl, totpReturnPath } from '../totpReturn.js';

describe('totpReturn', () => {
  it('round-trips the Security and bank connection screens', () => {
    for (const path of ['/settings/security', '/bank-connections/new']) {
      const url = totpEnrollUrl(path);

      expect(url.startsWith('/auth/totp-enroll?')).toBe(true);
      expect(totpReturnPath(url.slice(url.indexOf('?')))).toBe(path);
    }
  });

  it('falls back to the dashboard without a return path', () => {
    expect(totpReturnPath('')).toBe('/dashboard');
  });

  it('ignores a return path that is not one of the known screens', () => {
    expect(totpReturnPath('?returnTo=https%3A%2F%2Fevil.test')).toBe('/dashboard');
    expect(totpReturnPath('?returnTo=%2Ftransactions')).toBe('/dashboard');
  });
});
