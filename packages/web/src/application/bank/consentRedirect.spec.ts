import { describe, expect, it } from 'vitest';
import { connectionIdOfState, isMobileState, mobileReturnUrl } from './consentRedirect.js';

const ID = '01900000-0000-7000-8000-000000000001';

describe('connectionIdOfState', () => {
  it('reads the connection id of an Enable Banking state', () => {
    expect(connectionIdOfState(`${ID}.bm9uY2U.bWFj`)).toBe(ID);
  });

  it.each(['', 'garbage', `${ID}.only-nonce`, `${ID}.a.b.c`, 'not-an-id.n.m'])(
    'reads no connection from %j',
    (state) => {
      expect(connectionIdOfState(state)).toBeNull();
    },
  );
});

describe('isMobileState', () => {
  it('is true for a state whose nonce carries the mobile marker', () => {
    expect(isMobileState(`${ID}.m~bm9uY2U.bWFj`)).toBe(true);
  });

  it.each(['', 'garbage', `${ID}.bm9uY2U.bWFj`, `${ID}.xm~.bWFj`])('is false for %j', (state) => {
    expect(isMobileState(state)).toBe(false);
  });
});

describe('mobileReturnUrl', () => {
  it('carries status ok with the code and the state', () => {
    expect(mobileReturnUrl({ code: 'abc', state: 'a.b~c.d' })).toBe(
      'powerbudget://bank/consent/callback?status=ok&code=abc&state=a.b%7Ec.d',
    );
  });

  it('carries status error alone for a failed consent', () => {
    expect(mobileReturnUrl(null)).toBe('powerbudget://bank/consent/callback?status=error');
  });
});
