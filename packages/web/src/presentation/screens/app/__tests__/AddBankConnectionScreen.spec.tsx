import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { BankCatalogEntryDto } from '@power-budget/shared-app/contract';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { bankConnectionStore } from '../../../../composition.js';
import { goToConsent } from '../../../../application/bank/consentRedirect.js';
import { AddBankConnectionScreen } from '../AddBankConnectionScreen.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';
import { REQUIRES_TOTP_ENROLLMENT_ERROR } from '../../../../test/totpFixtures.js';

const api = spyOnApiClient();

vi.mock('../../../../application/bank/consentRedirect.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../application/bank/consentRedirect.js')>()),
  consentRedirectUri: () => 'https://app.test/bank/consent/callback',
  goToConsent: vi.fn(),
}));

/** The shape `GET /bank-connections/catalogue` returns: Enable Banking ids are `<country>:<name>`. */
const CATALOGUE: BankCatalogEntryDto[] = [
  {
    bankId: 'PL:PKO Bank Polski',
    name: 'PKO Bank Polski',
    countryCode: 'PL',
    logoUrl: 'https://enablebanking.com/brands/PL/PKO/',
    provider: 'enable_banking',
  },
  {
    bankId: 'PL:mBank',
    name: 'mBank',
    countryCode: 'PL',
    logoUrl: null,
    provider: 'enable_banking',
  },
  {
    bankId: 'wise',
    name: 'Wise',
    countryCode: 'PL',
    logoUrl: 'https://wise.com/favicon.ico',
    provider: 'wise_personal',
  },
];

function respond(data: unknown): ReturnType<typeof api.get.mockResolvedValue> {
  return api.get.mockResolvedValue({ data, status: 200, headers: {} });
}

async function pickBank(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name }));
}

describe('AddBankConnectionScreen', () => {
  beforeEach(() => {
    bankConnectionStore.resetSession();
    api.get.mockReset();
    api.post.mockReset();
    vi.mocked(goToConsent).mockReset();
  });

  it('lists the banks of the API and connects PKO through Enable Banking', async () => {
    respond(CATALOGUE);
    api.post.mockResolvedValueOnce({
      data: { consentUrl: 'https://tilisy.enablebanking.com/auth/abc', connectionId: 'c1' },
      status: 201,
      headers: {},
    });
    renderWithProviders(<AddBankConnectionScreen />);

    expect(screen.getByRole('heading', { name: 'Pick your bank' })).toBeInTheDocument();
    await pickBank('PKO Bank Polski');
    expect(screen.getByRole('heading', { name: 'What we will read' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to your bank' }));

    await waitFor(() => {
      expect(goToConsent).toHaveBeenCalledWith('https://tilisy.enablebanking.com/auth/abc');
    });
    expect(api.get).toHaveBeenCalledWith('/bank-connections/catalogue');
    expect(api.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PL:PKO Bank Polski',
      redirectUri: 'https://app.test/bank/consent/callback',
    });
  });

  it('connects Wise with its own provider', async () => {
    respond(CATALOGUE);
    api.post.mockResolvedValueOnce({
      data: { consentUrl: 'https://wise.test/connect', connectionId: 'c2' },
      status: 201,
      headers: {},
    });
    renderWithProviders(<AddBankConnectionScreen />);

    await pickBank('Wise');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to your bank' }));

    await waitFor(() => {
      expect(goToConsent).toHaveBeenCalledWith('https://wise.test/connect');
    });
    expect(api.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'wise_personal',
      bankId: 'wise',
      redirectUri: 'https://app.test/bank/consent/callback',
    });
  });

  it('shows no provider step and no GoCardless text', async () => {
    respond(CATALOGUE);
    const { container } = renderWithProviders(<AddBankConnectionScreen />);

    await pickBank('mBank');

    expect(screen.queryByText(/provider/i)).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/GoCardless/i);
  });

  it('filters the banks by the search text and says when none match', async () => {
    respond(CATALOGUE);
    renderWithProviders(<AddBankConnectionScreen />);
    await screen.findByRole('button', { name: 'mBank' });

    fireEvent.change(screen.getByLabelText('Search banks'), { target: { value: 'pko' } });
    expect(screen.getByRole('button', { name: 'PKO Bank Polski' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'mBank' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search banks'), { target: { value: 'zzz' } });
    expect(screen.getByText('No banks found. Try a different search.')).toBeInTheDocument();
  });

  it('says so when the catalogue cannot be loaded', async () => {
    api.get.mockRejectedValue(new Error('down'));
    renderWithProviders(<AddBankConnectionScreen />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the banks');
  });

  it('stays on the connect step and shows the error when the connection fails', async () => {
    respond(CATALOGUE);
    api.post.mockRejectedValueOnce(new Error('422'));
    renderWithProviders(<AddBankConnectionScreen />);
    await pickBank('mBank');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.click(screen.getByRole('button', { name: 'Continue to your bank' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to connect');
    expect(goToConsent).not.toHaveBeenCalled();
  });

  it('keeps the generic message for other API errors such as a 403 without the 2FA code', async () => {
    respond(CATALOGUE);
    api.post.mockRejectedValueOnce({
      response: { status: 403, data: { message: 'Connection to this bank already exists' } },
    });
    renderWithProviders(<AddBankConnectionScreen />);
    await pickBank('mBank');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.click(screen.getByRole('button', { name: 'Continue to your bank' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to connect');
    expect(
      screen.queryByRole('button', { name: 'Set up two-factor authentication' }),
    ).not.toBeInTheDocument();
  });

  it('asks to set up 2FA instead of "Failed to connect" when the API requires enrolment', async () => {
    respond(CATALOGUE);
    api.post.mockRejectedValueOnce(REQUIRES_TOTP_ENROLLMENT_ERROR);
    renderWithProviders(<AddBankConnectionScreen />);
    await pickBank('mBank');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.click(screen.getByRole('button', { name: 'Continue to your bank' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Set up two-factor authentication to connect a bank',
    );
    expect(screen.queryByText(/Failed to connect/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Set up two-factor authentication' }),
    ).toBeInTheDocument();
  });

  it('goes back one step at a time', async () => {
    respond(CATALOGUE);
    renderWithProviders(<AddBankConnectionScreen />);
    await pickBank('mBank');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'What we will read' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Pick your bank' })).toBeInTheDocument();
  });
});
