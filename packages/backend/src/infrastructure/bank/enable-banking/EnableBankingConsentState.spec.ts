import { BankConnectionId } from '@power-budget/core';
import { describe, expect, it } from 'vitest';
import { EnableBankingConsentState } from './EnableBankingConsentState.js';

const CONNECTION = BankConnectionId.of('00000000-0000-7000-8000-000000000001');
const OTHER = BankConnectionId.of('00000000-0000-7000-8000-000000000002');

describe('EnableBankingConsentState (BNK-004 D2)', () => {
  const state = new EnableBankingConsentState('server-secret');

  it('verifies a state it issued and returns the connection it is bound to', () => {
    expect(state.verify(state.issue(CONNECTION))).toBe(CONNECTION);
  });

  it('marks a mobile consent in the signed nonce and keeps a web one unmarked', () => {
    const mobile = state.issue(CONNECTION, 'mobile');
    const web = state.issue(CONNECTION, 'web');

    expect(mobile.split('.')[1]).toMatch(/^m~/);
    expect(web.split('.')[1]).not.toMatch(/^m~/);
    expect(state.verify(mobile)).toBe(CONNECTION);
  });

  it('rejects a web state turned into a mobile one', () => {
    const [id, nonce, mac] = state.issue(CONNECTION).split('.');

    expect(state.verify(`${id}.m~${nonce}.${mac}`)).toBeNull();
  });

  it('issues a fresh nonce each time', () => {
    expect(state.issue(CONNECTION)).not.toBe(state.issue(CONNECTION));
  });

  it('rejects a state moved to another connection id', () => {
    const [, nonce, mac] = state.issue(CONNECTION).split('.');

    expect(state.verify(`${OTHER}.${nonce}.${mac}`)).toBeNull();
  });

  it('rejects a changed nonce or mac and a state signed with another secret', () => {
    const [id, nonce, mac] = state.issue(CONNECTION).split('.');

    expect(state.verify(`${id}.x${nonce}.${mac}`)).toBeNull();
    expect(state.verify(`${id}.${nonce}.${mac}x`)).toBeNull();
    expect(state.verify(`${id}.${nonce}.`)).toBeNull();
    expect(
      new EnableBankingConsentState('other-secret').verify(state.issue(CONNECTION)),
    ).toBeNull();
  });

  it.each(['', 'a', 'a.b', 'a.b.c.d', '..', 'a..c'])('rejects the malformed state %j', (bad) => {
    expect(state.verify(bad)).toBeNull();
  });

  it('needs a secret', () => {
    expect(() => new EnableBankingConsentState('')).toThrow();
  });
});
