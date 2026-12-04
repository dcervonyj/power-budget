import { ROUTE_PATHS } from '../../../infrastructure/navigation/routePaths.js';

const RETURN_PARAM = 'returnTo';

/** The screens that send the user to 2FA set-up and take them back; anything else is ignored. */
const RETURN_PATHS: readonly string[] = [
  ROUTE_PATHS.settingsSecurity,
  ROUTE_PATHS.addBankConnection,
];

/** The enrol screen URL that brings the user back to `returnTo` once 2FA is on. */
export function totpEnrollUrl(returnTo: string): string {
  return `${ROUTE_PATHS.totpEnroll}?${RETURN_PARAM}=${encodeURIComponent(returnTo)}`;
}

/** Where to go after enrolling: the requested screen when it is a known one, else the dashboard. */
export function totpReturnPath(search: string): string {
  const requested = new URLSearchParams(search).get(RETURN_PARAM);

  return requested !== null && RETURN_PATHS.includes(requested) ? requested : ROUTE_PATHS.dashboard;
}
