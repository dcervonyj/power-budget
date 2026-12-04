import { describe, expect, it } from 'vitest';
import { connectionIdOfState, parseConsentReturn } from './consentReturn.js';

const ID = '01900000-0000-7000-8000-000000000001';
const RETURN = 'powerbudget://bank/consent/callback';

describe('parseConsentReturn', () => {
  it('reads the code and state of a completed consent', () => {
    expect(parseConsentReturn(`${RETURN}?status=ok&code=abc&state=${ID}.m%7En.mac`)).toEqual({
      kind: 'completed',
      code: 'abc',
      state: `${ID}.m~n.mac`,
    });
  });

  it.each([
    `${RETURN}?status=error`,
    `${RETURN}?status=ok&code=abc`,
    `${RETURN}?status=ok&state=s`,
    `${RETURN}?code=abc&state=s`,
    `${RETURN}`,
    'powerbudget://other/path?status=ok&code=a&state=s',
    'https://app.power-budget.com/bank/consent/callback?status=ok&code=a&state=s',
    '',
  ])('treats %j as a failure', (url) => {
    expect(parseConsentReturn(url)).toEqual({ kind: 'failed' });
  });
});

describe('connectionIdOfState', () => {
  it('reads the connection id of a consent state, mobile marker included', () => {
    expect(connectionIdOfState(`${ID}.m~n.mac`)).toBe(ID);
  });

  it.each(['', 'garbage', `${ID}.only`, 'not-an-id.n.m'])('reads none from %j', (state) => {
    expect(connectionIdOfState(state)).toBeNull();
  });
});
