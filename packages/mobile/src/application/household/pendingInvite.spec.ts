import { beforeEach, describe, expect, it } from 'vitest';
import { clearPendingInvite, peekPendingInvite, rememberInviteFromPath } from './pendingInvite.js';

describe('pendingInvite', () => {
  beforeEach(() => {
    clearPendingInvite();
  });

  it.each([
    ['/invite/accept?token=abc', 'abc'],
    ['invite/accept?token=abc%2Fdef', 'abc/def'],
    ['/invite/accept/?x=1&token=t9#frag', 't9'],
  ])('keeps the token of %s', (path, token) => {
    rememberInviteFromPath(path);

    expect(peekPendingInvite()).toBe(token);
  });

  it.each(['/auth/magic-link?token=abc', '/invite/accept', '/invite/accept?token=', '/dashboard'])(
    'ignores %s',
    (path) => {
      rememberInviteFromPath(path);

      expect(peekPendingInvite()).toBeNull();
    },
  );

  it('clears the kept token', () => {
    rememberInviteFromPath('/invite/accept?token=abc');
    clearPendingInvite();

    expect(peekPendingInvite()).toBeNull();
  });
});
