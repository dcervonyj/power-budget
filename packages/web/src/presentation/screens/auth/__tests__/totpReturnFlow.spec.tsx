import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import type { BankCatalogEntryDto } from '@power-budget/shared-app/contract';
import { bankConnectionStore, settingsStore } from '../../../../composition.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';
import {
  REQUIRES_TOTP_ENROLLMENT_ERROR,
  TOTP_ENROLLMENT_RESPONSE,
  totpStatusResponse,
} from '../../../../test/totpFixtures.js';
import { AddBankConnectionScreen } from '../../app/AddBankConnectionScreen.js';
import { SettingsSecurityTab } from '../../settings/SettingsSecurityTab.js';
import { TotpEnrollmentScreen } from '../TotpEnrollmentScreen.js';

const api = spyOnApiClient();

vi.mock('../../../../application/bank/consentRedirect.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../application/bank/consentRedirect.js')>()),
  consentRedirectUri: () => 'https://app.test/bank/consent/callback',
  goToConsent: vi.fn(),
}));

const CATALOGUE: BankCatalogEntryDto[] = [
  {
    bankId: 'PL:mBank',
    name: 'mBank',
    countryCode: 'PL',
    logoUrl: null,
    provider: 'enable_banking',
  },
];

function renderApp(url: string): void {
  renderWithProviders(
    <Routes>
      <Route path="/bank-connections/new" element={<AddBankConnectionScreen />} />
      <Route path="/auth/totp-enroll" element={<TotpEnrollmentScreen />} />
      <Route path="/settings/security" element={<SettingsSecurityTab />} />
    </Routes>,
    { url },
  );
}

async function enrol(): Promise<void> {
  fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
}

describe('2FA set-up return paths', () => {
  beforeEach(() => {
    bankConnectionStore.resetSession();
    settingsStore.resetSession();
    api.get.mockReset();
    api.post.mockReset();
  });

  it('bank connect without 2FA: shows the set-up message and button, enrols, returns to the bank screen', async () => {
    api.get.mockResolvedValue({ status: 200, headers: {}, data: CATALOGUE });
    api.post.mockImplementation((url: string) => {
      if (url === '/bank-connections') {
        return Promise.reject(REQUIRES_TOTP_ENROLLMENT_ERROR);
      }
      if (url === '/auth/totp/enable') {
        return Promise.resolve(TOTP_ENROLLMENT_RESPONSE);
      }

      return Promise.resolve({ status: 204, headers: {}, data: undefined });
    });
    renderApp('/bank-connections/new');
    fireEvent.click(await screen.findByRole('button', { name: 'mBank' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to your bank' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Set up two-factor authentication to connect a bank',
    );
    expect(screen.queryByText(/Failed to connect/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set up two-factor authentication' }));
    await enrol();

    expect(await screen.findByRole('heading', { name: 'Pick your bank' })).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/totp/verify', { code: '123456' });
  });

  it('Security: enrols from the button and comes back to Security showing status on', async () => {
    api.get.mockResolvedValueOnce(totpStatusResponse(false));
    api.post.mockImplementation((url: string) =>
      Promise.resolve(
        url === '/auth/totp/enable'
          ? TOTP_ENROLLMENT_RESPONSE
          : { status: 204, headers: {}, data: undefined },
      ),
    );
    renderApp('/settings/security');
    expect(await screen.findByRole('status')).toHaveTextContent('Status: off');
    api.get.mockResolvedValue(totpStatusResponse(true));

    fireEvent.click(screen.getByRole('button', { name: 'Set up two-factor authentication' }));
    await enrol();

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Status: on');
    });
  });
});
