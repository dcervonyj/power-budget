import { createMock } from '@golevelup/ts-jest';
import React from 'react';
import type { ComponentProps } from 'react';
import { IntlProvider } from 'react-intl';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { BankCatalogEntryDto, BankConnectionDto } from '@power-budget/shared-app/contract';
import { ThemeProvider } from '../../../theme/index.js';
import { MESSAGES } from '../../../glass/atoms/__tests__/glassTestUtils.js';
import banksEn from '../../../../../assets/locales/en/banks.json';
import { AddBankConnectionScreen } from '../AddBankConnectionScreen.js';
import { BankConnectionsScreen } from '../BankConnectionsScreen.js';
import { bankConnectionsStore } from '../../../../infrastructure/index.js';
import { browser, http } from './bankTestDoubles.js';

jest.mock('../../../../infrastructure/index.js', () => {
  const { BankConnectionsStore } = jest.requireActual(
    '../../../../application/bank/BankConnectionsStore.js',
  );
  const doubles = jest.requireActual('./bankTestDoubles.js');

  return { bankConnectionsStore: new BankConnectionsStore(doubles.http, doubles.browser) };
});
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const PKO_ID = '01900000-0000-7000-8000-000000000001';
const STATE = `${PKO_ID}.m~nonce.mac`;
const CONSENT_URL = `https://bank.test/consent?state=${encodeURIComponent(STATE)}`;
const RETURN = 'powerbudget://bank/consent/callback';
const CATALOGUE: BankCatalogEntryDto[] = [
  {
    bankId: 'PL:PKO Bank Polski',
    name: 'PKO Bank Polski',
    countryCode: 'PL',
    logoUrl: null,
    provider: 'enable_banking',
  },
  {
    bankId: 'PL:mBank',
    name: 'mBank',
    countryCode: 'PL',
    logoUrl: null,
    provider: 'enable_banking',
  },
];

function connection(overrides: Partial<BankConnectionDto>): BankConnectionDto {
  return {
    id: PKO_ID,
    householdId: 'h',
    userId: 'u',
    provider: 'enable_banking',
    bankId: 'PL:PKO Bank Polski',
    status: 'active',
    expiresAt: '2027-03-01T10:00:00.000Z',
    disconnectedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function ok<T>(data: T): Promise<{ status: number; data: T; headers: Record<string, string> }> {
  return Promise.resolve({ status: 200, data, headers: {} });
}

async function renderScreen(element: React.ReactElement) {
  return await render(
    <ThemeProvider>
      <IntlProvider locale="en" messages={{ ...MESSAGES.en, ...banksEn }}>
        {element}
      </IntlProvider>
    </ThemeProvider>,
  );
}

async function listScreen(navigate = jest.fn()) {
  const navigation = { navigate };
  await renderScreen(
    <BankConnectionsScreen
      {...createMock<ComponentProps<typeof BankConnectionsScreen>>({ navigation })}
    />,
  );
}

async function addScreen(navigate = jest.fn()) {
  const navigation = { navigate };
  await renderScreen(
    <AddBankConnectionScreen
      {...createMock<ComponentProps<typeof AddBankConnectionScreen>>({ navigation })}
    />,
  );
}

beforeEach(() => {
  http.get.mockReset();
  http.post.mockReset();
  browser.open.mockReset();
  bankConnectionsStore.resetSession();
});

describe('BankConnectionsScreen', () => {
  it('shows the empty state and opens the add screen from it', async () => {
    http.get.mockReturnValue(ok([]));
    const navigate = jest.fn();
    await listScreen(navigate);

    expect(await screen.findByText('No bank connections yet')).toBeTruthy();
    await fireEvent.press(screen.getByText('Add connection'));

    expect(navigate).toHaveBeenCalledWith('AddBankConnection');
  });

  it('lists connections by display name with their status, never by raw id', async () => {
    http.get.mockReturnValue(
      ok([
        connection({}),
        connection({
          id: 'b',
          bankId: 'MBANK_BREXPLPW',
          status: 'reconnect_required',
          expiresAt: null,
        }),
      ]),
    );
    await listScreen();

    expect(await screen.findByText('PKO Bank Polski')).toBeTruthy();
    expect(screen.getByText('mBank')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('Reconnect needed')).toBeTruthy();
    expect(screen.queryByText(/PL:PKO/)).toBeNull();
    expect(screen.queryByText(/MBANK_BREXPLPW/)).toBeNull();
    expect(screen.queryByText(/gocardless/i)).toBeNull();
  });

  it('shows an error with a retry when the list cannot be loaded', async () => {
    http.get.mockRejectedValueOnce(new Error('HTTP 500')).mockReturnValueOnce(ok([connection({})]));
    await listScreen();

    expect(await screen.findByText('Could not load your bank connections.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));

    expect(await screen.findByText('PKO Bank Polski')).toBeTruthy();
  });
});

describe('BankConnectionsScreen actions', () => {
  const ENDED = connection({
    id: 'b',
    bankId: 'PL:mBank',
    status: 'reconnect_required',
    expiresAt: null,
  });

  it('reconnects a connection that needs it through the consent in the system browser', async () => {
    http.get.mockReturnValue(ok([ENDED]));
    http.post.mockReturnValue(ok({ consentUrl: CONSENT_URL, connectionId: PKO_ID }));
    browser.open.mockResolvedValue({ kind: 'closed' });
    await listScreen();

    await fireEvent.press(await screen.findByText('Reconnect'));

    expect(
      await screen.findByText('You closed the bank page before finishing. Nothing was connected.'),
    ).toBeTruthy();
    expect(http.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PL:mBank',
      redirectUri: 'https://app.power-budget.com/bank/consent/callback',
      client: 'mobile',
    });
  });

  it('refreshes an active connection and reloads the list', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockReturnValue(ok({ jobId: null }));
    await listScreen();

    await fireEvent.press(await screen.findByText('Refresh'));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith(`/bank-connections/${PKO_ID}/refresh`, {});
    });
    await waitFor(() => {
      expect(http.get).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText('Could not refresh this connection. Please try again.')).toBeNull();
  });

  it('retries the failed refresh from the error', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockRejectedValueOnce(new Error('HTTP 500')).mockReturnValue(ok({ jobId: null }));
    await listScreen();
    await fireEvent.press(await screen.findByText('Refresh'));
    await fireEvent.press(await screen.findByText('Retry'));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledTimes(2);
    });
    expect(http.post).toHaveBeenLastCalledWith(`/bank-connections/${PKO_ID}/refresh`, {});
  });

  it('says so when a refresh fails and keeps the list', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockRejectedValue(new Error('HTTP 500'));
    await listScreen();

    await fireEvent.press(await screen.findByText('Refresh'));

    expect(
      await screen.findByText('Could not refresh this connection. Please try again.'),
    ).toBeTruthy();
    expect(screen.getByText('PKO Bank Polski')).toBeTruthy();
  });
});

describe('AddBankConnectionScreen', () => {
  function answerCatalogue(): void {
    http.get.mockImplementation((url: string) =>
      url === '/bank-connections/catalogue' ? ok(CATALOGUE) : ok([connection({})]),
    );
    http.post.mockReturnValue(ok({ consentUrl: CONSENT_URL, connectionId: PKO_ID }));
  }

  it('shows an error with a retry when the catalogue cannot be loaded', async () => {
    http.get.mockRejectedValueOnce(new Error('HTTP 500')).mockReturnValueOnce(ok(CATALOGUE));
    await addScreen();

    expect(await screen.findByText('Could not load the list of banks.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));

    expect(await screen.findByText('mBank')).toBeTruthy();
  });

  it('offers no stale banks beneath the error when a reload fails', async () => {
    http.get.mockReturnValueOnce(ok(CATALOGUE)).mockRejectedValueOnce(new Error('HTTP 500'));
    await addScreen();
    await screen.findByText('mBank');

    await bankConnectionsStore.loadCatalogue();

    expect(await screen.findByText('Could not load the list of banks.')).toBeTruthy();
    expect(screen.queryByText('mBank')).toBeNull();
    expect(screen.queryByLabelText('Connect mBank')).toBeNull();
  });

  it('connects a bank: consent in the system browser, completed from the deep link, back to the list', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${encodeURIComponent(STATE)}`,
    });
    const navigate = jest.fn();
    await addScreen(navigate);

    await fireEvent.press(await screen.findByLabelText('Connect PKO Bank Polski'));

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith('BankConnections');
    });
    expect(http.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PL:PKO Bank Polski',
      redirectUri: 'https://app.power-budget.com/bank/consent/callback',
      client: 'mobile',
    });
    expect(browser.open).toHaveBeenCalledWith(CONSENT_URL);
    expect(http.get).toHaveBeenCalledWith(
      `/bank-connections/${PKO_ID}/complete?code=abc&state=${PKO_ID}.m%7Enonce.mac`,
    );
    expect(bankConnectionsStore.connections.map((row) => row.name)).toEqual(['PKO Bank Polski']);
  });

  it('says nothing was connected when the browser is closed before the end', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'closed' });
    const navigate = jest.fn();
    await addScreen(navigate);

    await fireEvent.press(await screen.findByLabelText('Connect mBank'));

    expect(
      await screen.findByText('You closed the bank page before finishing. Nothing was connected.'),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    expect(http.get).not.toHaveBeenCalledWith(expect.stringContaining('/complete'));
  });

  it('shows an error when the bank sends the user back with status=error', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'returned', url: `${RETURN}?status=error` });
    const navigate = jest.fn();
    await addScreen(navigate);

    await fireEvent.press(await screen.findByLabelText('Connect mBank'));

    expect(
      await screen.findByText('The bank connection did not complete. Please try again.'),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });
});
