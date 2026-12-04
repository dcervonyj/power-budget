import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { BankConnectionId } from '@power-budget/core';

const LABEL = 'power-budget:eb-consent-state:v1';
const NONCE_BYTES = 16;
const MOBILE_NONCE_PREFIX = 'm~';

export type ConsentClient = 'web' | 'mobile';

/**
 * The `state` of an Enable Banking consent: `<connectionId>.<nonce>.<mac>`. The MAC is an
 * HMAC-SHA256 of the connection id and the nonce under a server secret, so a callback state can
 * be neither forged nor moved to another connection. The nonce is fresh for every consent.
 */
export class EnableBankingConsentState {
  constructor(private readonly secret: string) {
    if (secret === '') {
      throw new Error('EnableBankingConsentState needs a non-empty secret');
    }
  }

  /**
   * `client` is the app that started the consent. A mobile consent gets a nonce that starts with
   * `m~` (`~` is outside the base64url alphabet, so a web nonce never does). The nonce is under
   * the MAC, so the marker cannot be changed; the callback page reads it only to pick where to
   * send the user back to, never to grant anything.
   */
  issue(
    connectionId: BankConnectionId,
    client: ConsentClient = 'web',
    random = randomBytes(NONCE_BYTES).toString('base64url'),
  ): string {
    const nonce = client === 'mobile' ? `${MOBILE_NONCE_PREFIX}${random}` : random;
    const body = `${connectionId}.${nonce}`;

    return `${body}.${this.mac(body)}`;
  }

  /** The connection id the state was issued for, or null when the state is not one of ours. */
  verify(state: string): string | null {
    const parts = state.split('.');
    const [connectionId, nonce, mac] = parts;
    if (parts.length !== 3 || !connectionId || !nonce || !mac) {
      return null;
    }

    return this.matches(`${connectionId}.${nonce}`, mac) ? connectionId : null;
  }

  private matches(body: string, mac: string): boolean {
    const expected = Buffer.from(this.mac(body));
    const actual = Buffer.from(mac);

    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private mac(body: string): string {
    return createHmac('sha256', this.secret).update(`${LABEL}|${body}`).digest('base64url');
  }
}
