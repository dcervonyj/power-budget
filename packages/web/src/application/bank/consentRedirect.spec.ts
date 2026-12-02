import { describe, expect, it } from 'vitest';
import { connectionIdOfState } from './consentRedirect.js';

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
