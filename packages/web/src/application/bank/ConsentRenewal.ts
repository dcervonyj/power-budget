import { RENEWAL_WINDOW_DAYS, consentStateOf } from '@power-budget/shared-app';
import type { ConsentState } from '@power-budget/shared-app';
// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import type { BankConnection } from '../../infrastructure/api/BankConnectionMapper.js';

export { RENEWAL_WINDOW_DAYS, consentStateOf };
export type { ConsentState };

/** Connections whose consent runs out within a week or already has. */
export function connectionsToRenew(
  connections: readonly BankConnection[],
  now: Date,
): BankConnection[] {
  return connections.filter((connection) => isRenewalDue(consentStateOf(connection, now)));
}

function isRenewalDue(state: ConsentState): boolean {
  return state.kind === 'expiring' || state.kind === 'expired';
}
