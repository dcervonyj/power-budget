import type { BankConnectionsStore } from '../../application/bank/BankConnectionsStore.js';

export interface SessionSource {
  isAuthenticated(): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * Resets the bank store whenever the signed-in state flips (sign-out, session loss, sign-in), so
 * a user never sees, or acts on, the previous session's bank data or in-flight requests.
 */
export function bindBankSession(
  source: SessionSource,
  store: Pick<BankConnectionsStore, 'resetSession'>,
): () => void {
  const state = { signedIn: source.isAuthenticated() };

  return source.subscribe(() => {
    const signedIn = source.isAuthenticated();
    if (signedIn !== state.signedIn) {
      state.signedIn = signedIn;
      store.resetSession();
    }
  });
}
