import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { settingsStore } from '../../../../composition.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';
import { totpStatusResponse } from '../../../../test/totpFixtures.js';
import { SettingsSecurityTab } from '../SettingsSecurityTab.js';

const api = spyOnApiClient();

function Where(): React.JSX.Element {
  const { pathname, search } = useLocation();

  return <p>{`at ${pathname}${search}`}</p>;
}

function renderTab(): void {
  renderWithProviders(
    <Routes>
      <Route path="/settings/security" element={<SettingsSecurityTab />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { url: '/settings/security' },
  );
}

describe('SettingsSecurityTab', () => {
  beforeEach(() => {
    settingsStore.resetSession();
    api.get.mockReset();
  });

  it('shows status off and a set-up button that opens the enrol flow, returning to Security', async () => {
    api.get.mockResolvedValue(totpStatusResponse(false));
    renderTab();

    expect(await screen.findByRole('status')).toHaveTextContent('Status: off');
    fireEvent.click(screen.getByRole('button', { name: 'Set up two-factor authentication' }));

    expect(
      await screen.findByText('at /auth/totp-enroll?returnTo=%2Fsettings%2Fsecurity'),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/auth/totp/status');
  });

  it('shows status on and no set-up button', async () => {
    api.get.mockResolvedValue(totpStatusResponse(true));
    renderTab();

    expect(await screen.findByRole('status')).toHaveTextContent('Status: on');
    expect(
      screen.queryByRole('button', { name: 'Set up two-factor authentication' }),
    ).not.toBeInTheDocument();
  });

  it('says so when the status cannot be loaded, and retries', async () => {
    api.get.mockRejectedValueOnce(new Error('down'));
    renderTab();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the two-factor authentication status.',
    );
    api.get.mockResolvedValue(totpStatusResponse(true));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Status: on');
    });
  });
});
