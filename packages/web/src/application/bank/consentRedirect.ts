// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { ROUTE_PATHS } from '../../infrastructure/navigation/routePaths.js';

/** Where the bank sends the user back after consent: the app's consent callback page. */
export function consentRedirectUri(): string {
  return `${window.location.origin}${ROUTE_PATHS.bankConsentCallback}`;
}

/** Leaves the app for the bank's consent page. */
export function goToConsent(consentUrl: string): void {
  window.location.assign(consentUrl);
}

const PENDING_CONSENT_KEY = 'pb.bank.pendingConsent';

/** The connection a consent is for: the bank's redirect carries only `code` and `state`. */
export function rememberPendingConsent(connectionId: string): void {
  window.sessionStorage.setItem(PENDING_CONSENT_KEY, connectionId);
}

/** The connection of the consent the user just came back from, or null when none is pending. */
export function pendingConsent(): string | null {
  return window.sessionStorage.getItem(PENDING_CONSENT_KEY);
}

export function clearPendingConsent(): void {
  window.sessionStorage.removeItem(PENDING_CONSENT_KEY);
}
