import type { PsuContext } from './entities.js';

/**
 * The PSU context only when all three parts are present and non-blank; the bank must see a
 * present user, so a partial context counts as none (the request is unattended).
 */
export function validPsu(psu: PsuContext | undefined | null): PsuContext | undefined {
  if (psu === undefined || psu === null) {
    return undefined;
  }
  const complete =
    psu.ipAddress.trim() !== '' && psu.userAgent.trim() !== '' && psu.acceptLanguage.trim() !== '';

  return complete ? psu : undefined;
}
