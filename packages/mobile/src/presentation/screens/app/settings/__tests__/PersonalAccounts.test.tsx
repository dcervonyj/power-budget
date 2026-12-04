import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import type { AccountDto } from '@power-budget/shared-app/contract';
import { ThemeProvider } from '../../../../theme/index.js';
import { SettingsView } from '../SettingsView.js';
import { usePersonalAccounts } from '../usePersonalAccounts.js';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../../../../theme/useMotion.js', () => ({
  useReducedMotion: (): boolean => true,
  useLoopsEnabled: (): boolean => false,
  useAppActive: (): boolean => true,
}));

const mockGet = jest.fn();
const mockPatch = jest.fn();

jest.mock('../../../../../infrastructure/index.js', () => ({
  apiClient: {
    get: (url: string): Promise<unknown> => mockGet(url),
    patch: (url: string, body: unknown): Promise<unknown> => mockPatch(url, body),
    sessionId: 1,
  },
}));

// Shapes copied from the API contract (AccountDto, GET /accounts).
const CARD: AccountDto = {
  id: '0b6f3c1e-7a52-4d0e-9d3b-2f1a4c5e6d70',
  kind: 'bank',
  name: 'Main card',
  currency: 'PLN',
  isPersonal: false,
  connectionId: '5d0f8f0a-3d0c-4b53-8a55-0c9b6d1e2f33',
  balance: { amountMinor: '150000', currency: 'PLN' },
  lastSyncedAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-06-15T10:00:00.000Z',
};
const CASH: AccountDto = {
  id: '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f',
  kind: 'manual',
  name: 'Cash',
  currency: 'EUR',
  isPersonal: true,
  connectionId: null,
  balance: null,
  lastSyncedAt: null,
  createdAt: '2026-07-01T08:00:00.000Z',
};

/** The settings screen's Accounts section with its real data hook. */
function AccountsHarness(): React.JSX.Element {
  const accounts = usePersonalAccounts();

  return (
    <SettingsView
      loadState="ready"
      profile={null}
      nameDraft=""
      nameSave="idle"
      preference="system"
      baseCurrency={null}
      preferencesError={false}
      biometricAvailable={false}
      biometricEnabled={false}
      biometricError={false}
      signingOut={false}
      onRetry={jest.fn()}
      onNameChange={jest.fn()}
      onNameSave={jest.fn()}
      onPreferenceChange={jest.fn()}
      onLocaleChange={jest.fn()}
      onCurrencyChange={jest.fn()}
      onBiometricChange={jest.fn()}
      onSignOut={jest.fn()}
      accounts={accounts}
    />
  );
}

async function renderLoaded(): Promise<void> {
  await render(
    <ThemeProvider>
      <IntlProvider locale="en" defaultLocale="en">
        <AccountsHarness />
      </IntlProvider>
    </ThemeProvider>,
  );
  await waitFor(() => {
    expect(mockGet).toHaveBeenCalledWith('/accounts');
  });
}

describe('Settings accounts section (ACC-001)', () => {
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue({ data: [CARD, CASH] });
    mockPatch.mockReset();
  });

  it('AC1: lists the own accounts with their personal mark', async () => {
    await renderLoaded();

    expect(
      await screen.findByRole('switch', { name: 'Main card (PLN) is personal', checked: false }),
    ).toBeOnTheScreen();
    expect(
      screen.getByRole('switch', { name: 'Cash (EUR) is personal', checked: true }),
    ).toBeOnTheScreen();
  });

  it('AC1: marks a shared account personal', async () => {
    mockPatch.mockResolvedValue({ data: { ...CARD, isPersonal: true } });
    await renderLoaded();

    await fireEvent.press(
      await screen.findByRole('switch', { name: 'Main card (PLN) is personal' }),
    );

    expect(
      await screen.findByRole('switch', { name: 'Main card (PLN) is personal', checked: true }),
    ).toBeOnTheScreen();
    expect(mockPatch).toHaveBeenCalledTimes(1);
    expect(mockPatch).toHaveBeenCalledWith(`/accounts/${CARD.id}`, { isPersonal: true });
  });

  it('AC1: shares a personal account again', async () => {
    mockPatch.mockResolvedValue({ data: { ...CASH, isPersonal: false } });
    await renderLoaded();

    await fireEvent.press(await screen.findByRole('switch', { name: 'Cash (EUR) is personal' }));

    expect(
      await screen.findByRole('switch', { name: 'Cash (EUR) is personal', checked: false }),
    ).toBeOnTheScreen();
    expect(mockPatch).toHaveBeenCalledWith(`/accounts/${CASH.id}`, { isPersonal: false });
  });

  it('keeps the stored mark and says so when the change is refused', async () => {
    mockPatch.mockRejectedValue(new Error('account_not_found'));
    await renderLoaded();

    await fireEvent.press(
      await screen.findByRole('switch', { name: 'Main card (PLN) is personal' }),
    );

    expect(await screen.findByText('Could not save. Please try again.')).toBeOnTheScreen();
    expect(
      screen.getByRole('switch', { name: 'Main card (PLN) is personal', checked: false }),
    ).toBeOnTheScreen();
  });

  it('says so when there are no accounts', async () => {
    mockGet.mockResolvedValue({ data: [] });
    await renderLoaded();

    expect(await screen.findByText('You have no accounts yet.')).toBeOnTheScreen();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('offers a retry when the accounts cannot be loaded', async () => {
    mockGet.mockRejectedValueOnce(new Error('network'));
    await renderLoaded();

    expect(await screen.findByText('Could not load your accounts.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));

    expect(
      await screen.findByRole('switch', { name: 'Main card (PLN) is personal' }),
    ).toBeOnTheScreen();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});
