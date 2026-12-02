export const CONSENT_RETURN_URL = 'powerbudget://bank/consent/callback';

/** The web callback page of the app: the one redirect URL registered at the bank provider. */
export const CONSENT_REDIRECT_URI = 'https://app.power-budget.com/bank/consent/callback';

export type ConsentReturn =
  | { readonly kind: 'completed'; readonly code: string; readonly state: string }
  | { readonly kind: 'failed' };

const STATE_CONNECTION_ID =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[^.]+\.[^.]+$/i;

/**
 * Reads the deep link the web callback page sent the app back to:
 * `powerbudget://bank/consent/callback?status=ok&code=..&state=..` or `?status=error`.
 * Anything else, including a link for another path, counts as a failure.
 */
export function parseConsentReturn(url: string): ConsentReturn {
  if (!url.startsWith(`${CONSENT_RETURN_URL}?`)) {
    return { kind: 'failed' };
  }
  const query = new URLSearchParams(url.slice(CONSENT_RETURN_URL.length + 1));
  const code = query.get('code');
  const state = query.get('state');
  if (query.get('status') !== 'ok' || !code || !state) {
    return { kind: 'failed' };
  }

  return { kind: 'completed', code, state };
}

/** The connection a consent state belongs to (`<connectionId>.<nonce>.<mac>`), or null. */
export function connectionIdOfState(state: string): string | null {
  return STATE_CONNECTION_ID.exec(state)?.[1] ?? null;
}
