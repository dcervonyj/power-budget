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

const STATE_CONNECTION_ID =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[^.]+\.[^.]+$/i;

/**
 * The connection an Enable Banking callback belongs to. The bank returns only `code` and `state`;
 * the state is `<connectionId>.<nonce>.<mac>` and the backend checks the mac, so each callback
 * names its own connection, however many consents are open in the browser.
 */
export function connectionIdOfState(state: string): string | null {
  return STATE_CONNECTION_ID.exec(state)?.[1] ?? null;
}
