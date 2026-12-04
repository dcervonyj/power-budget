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

const MOBILE_NONCE_PREFIX = 'm~';
const MOBILE_RETURN_URL = 'powerbudget://bank/consent/callback';

/**
 * True when the app that started the consent was the mobile app: the backend signs a `m~` marker
 * into the state's nonce. The page uses it only to pick where to send the user back to; the
 * backend still checks the state before it activates anything.
 */
export function isMobileState(state: string): boolean {
  return state.split('.')[1]?.startsWith(MOBILE_NONCE_PREFIX) ?? false;
}

/**
 * The app deep link a mobile consent returns to. The system browser holds no web session, so the
 * page cannot complete the consent itself: it hands the bank's `code` and `state` to the app,
 * which completes it with its own session. A failure carries `status=error` only.
 */
export function mobileReturnUrl(result: { code: string; state: string } | null): string {
  if (result === null) {
    return `${MOBILE_RETURN_URL}?status=error`;
  }
  const query = new URLSearchParams({ status: 'ok', code: result.code, state: result.state });

  return `${MOBILE_RETURN_URL}?${query.toString()}`;
}

/** Leaves the page for the app deep link. */
export function returnToApp(url: string): void {
  window.location.assign(url);
}
