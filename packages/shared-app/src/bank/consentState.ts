import type { BankConnectionStatusDto } from '../contract/index.js';

export type ConsentState =
  | { readonly kind: 'active' }
  | { readonly kind: 'expiring'; readonly daysLeft: number }
  | { readonly kind: 'expired' }
  | { readonly kind: 'reconnect' }
  | { readonly kind: 'disconnected' };

export interface ConsentSubject {
  readonly status: BankConnectionStatusDto;
  readonly expiresAt: Date | null;
}

export const RENEWAL_WINDOW_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where the bank consent of a connection stands: web and mobile cards read this. */
export function consentStateOf(connection: ConsentSubject, now: Date): ConsentState {
  if (connection.status === 'disconnected') {
    return { kind: 'disconnected' };
  }
  if (connection.status === 'reconnect_required') {
    return { kind: 'reconnect' };
  }
  const expiresAt = connection.expiresAt;
  if (connection.status === 'expired' || (expiresAt !== null && expiresAt <= now)) {
    return { kind: 'expired' };
  }
  if (expiresAt !== null && expiresAt.getTime() - now.getTime() < RENEWAL_WINDOW_DAYS * DAY_MS) {
    return {
      kind: 'expiring',
      daysLeft: Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS),
    };
  }

  return { kind: 'active' };
}
