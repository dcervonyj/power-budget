import { createMock } from '@golevelup/ts-jest';
import React from 'react';
import type { ComponentProps } from 'react';
import { IntlProvider } from 'react-intl';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { BankCatalogEntryDto } from '@power-budget/shared-app/contract';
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

const CATALOGUE: BankCatalogEntryDto[] = [
  {
    bankId: 'PL:PKO Bank Polski',
    name: 'PKO Bank Polski',
    countryCode: 'PL',
    logoUrl: null,
    provider: 'enable_banking',
  },
];

/**
 * The 403 `POST /bank-connections` answers when the user has no 2FA, as BankController builds it
 * (pinned by BankController.totp.spec.ts in the backend), wrapped the way the HTTP client rejects.
 */
const REQUIRES_TOTP_ENROLLMENT_ERROR = {
  response: {
    status: 403,
    data: { code: 'requires_totp_enrollment', redirectHint: '/auth/totp/enroll' },
  },
};
const SERVER_ERROR = { response: { status: 500, data: { code: 'internal_error' } } };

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

async function addScreen(navigate: jest.Mock) {
  const navigation = { navigate };
  await renderScreen(
    <AddBankConnectionScreen
      {...createMock<ComponentProps<typeof AddBankConnectionScreen>>({ navigation })}
    />,
  );
}

async function pickPko(): Promise<void> {
  await fireEvent.press(await screen.findByLabelText('Connect PKO Bank Polski'));
  await fireEvent.press(await screen.findByLabelText('Continue to your bank: PKO Bank Polski'));
}

beforeEach(() => {
  http.get.mockReset();
  http.post.mockReset();
  browser.open.mockReset();
  bankConnectionsStore.resetSession();
  http.get.mockImplementation((url: string) =>
    url === '/bank-connections/catalogue' ? ok(CATALOGUE) : ok([]),
  );
});

describe('bank connect when two-factor authentication is off (mobile)', () => {
  it('shows the set-up message and a button to the enrolment, not the generic failure', async () => {
    http.post.mockRejectedValue(REQUIRES_TOTP_ENROLLMENT_ERROR);
    const navigate = jest.fn();
    await addScreen(navigate);

    await pickPko();

    expect(
      await screen.findByText('Set up two-factor authentication to connect a bank'),
    ).toBeTruthy();
    expect(
      screen.queryByText('The bank connection did not complete. Please try again.'),
    ).toBeNull();
    expect(http.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PL:PKO Bank Polski',
      redirectUri: 'https://app.power-budget.com/bank/consent/callback',
      client: 'mobile',
    });
    expect(browser.open).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Set up two-factor authentication'));

    expect(navigate).toHaveBeenCalledWith('TotpEnrollment', { returnTo: 'AddBankConnection' });
  });

  it('keeps the current message for other bank-connect errors', async () => {
    http.post.mockRejectedValue(SERVER_ERROR);
    await addScreen(jest.fn());

    await pickPko();

    expect(
      await screen.findByText('The bank connection did not complete. Please try again.'),
    ).toBeTruthy();
    expect(screen.queryByText('Set up two-factor authentication to connect a bank')).toBeNull();
    expect(screen.queryByText('Set up two-factor authentication')).toBeNull();
  });

  it('shows the same set-up button on the connections list after a reconnect', async () => {
    http.get.mockImplementation((url: string) =>
      url === '/bank-connections'
        ? ok([
            {
              id: 'c1',
              householdId: 'h',
              userId: 'u',
              provider: 'enable_banking',
              bankId: 'PL:PKO Bank Polski',
              status: 'reconnect_required',
              expiresAt: null,
              disconnectedAt: null,
              createdAt: '2026-12-01T10:00:00.000Z',
            },
          ])
        : ok(CATALOGUE),
    );
    http.post.mockRejectedValue(REQUIRES_TOTP_ENROLLMENT_ERROR);
    const navigate = jest.fn();
    await renderScreen(
      <BankConnectionsScreen
        {...createMock<ComponentProps<typeof BankConnectionsScreen>>({ navigation: { navigate } })}
      />,
    );

    await fireEvent.press(await screen.findByText('Reconnect'));
    await fireEvent.press(await screen.findByText('Set up two-factor authentication'));

    expect(navigate).toHaveBeenCalledWith('TotpEnrollment', { returnTo: 'AddBankConnection' });
  });
});
