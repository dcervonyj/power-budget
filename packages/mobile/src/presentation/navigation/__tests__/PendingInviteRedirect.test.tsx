import React from 'react';
import { render } from '@testing-library/react-native';
import {
  clearPendingInvite,
  rememberInviteFromPath,
} from '../../../application/household/pendingInvite.js';
import { PendingInviteRedirect } from '../PendingInviteRedirect.js';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

beforeEach(() => {
  mockNavigate.mockReset();
  clearPendingInvite();
});

describe('PendingInviteRedirect', () => {
  it('opens the household screen with the token of an invite link opened while signed out', async () => {
    rememberInviteFromPath('/invite/accept?token=after-login');

    await render(<PendingInviteRedirect />);

    expect(mockNavigate).toHaveBeenCalledWith('Household', { token: 'after-login' });
  });

  it('does nothing when no invite link was opened', async () => {
    await render(<PendingInviteRedirect />);

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
