import { describe, expect, it, vi } from 'vitest';
import { bindBankSession } from './bindBankSession.js';

function source(initial: boolean) {
  const state = { signedIn: initial, listener: () => undefined as void };

  return {
    state,
    isAuthenticated: () => state.signedIn,
    subscribe: (listener: () => void) => {
      state.listener = listener;

      return () => undefined;
    },
  };
}

describe('bindBankSession', () => {
  it('resets the store on sign-out and on sign-in, not on a token refresh', () => {
    const tokens = source(true);
    const resetSession = vi.fn();
    bindBankSession(tokens, { resetSession });

    tokens.state.listener();
    expect(resetSession).not.toHaveBeenCalled();

    tokens.state.signedIn = false;
    tokens.state.listener();
    tokens.state.signedIn = true;
    tokens.state.listener();

    expect(resetSession).toHaveBeenCalledTimes(2);
  });
});
