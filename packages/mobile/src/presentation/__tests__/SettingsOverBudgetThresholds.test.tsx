import React from 'react';
import type { ComponentProps } from 'react';
import { createMock } from '@golevelup/ts-jest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import { ThemeProvider } from '../theme/index.js';
import { SettingsScreen } from '../screens/app/SettingsScreen.js';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../theme/useMotion.js', () => ({
  useReducedMotion: (): boolean => true,
  useLoopsEnabled: (): boolean => false,
  useAppActive: (): boolean => true,
}));

const mockSetLocale = jest.fn();

jest.mock('../LocaleProvider.js', () => ({
  useAppLocale: (): object => ({ locale: 'en', setLocale: mockSetLocale }),
}));

const PROFILE = {
  id: 'u1',
  email: 'anna@example.com',
  displayName: 'Anna',
  locale: 'en',
  localePreference: 'en',
  defaultLocale: 'en',
  baseCurrency: 'PLN',
  timezone: 'Europe/Warsaw',
  householdId: 'h1',
};

const NOTIFICATIONS = '/households/notification-settings';
const mockGet = jest.fn();
const mockPut = jest.fn();

jest.mock('../../infrastructure/index.js', () => ({
  apiClient: {
    get: (url: string): Promise<unknown> => mockGet(url),
    put: (url: string, body: unknown): Promise<unknown> => mockPut(url, body),
    patch: (): Promise<unknown> => Promise.resolve({ data: PROFILE }),
    signOut: (): Promise<void> => Promise.resolve(),
    sessionId: 1,
  },
  biometricUnlockService: {
    canUseBiometrics: (): Promise<boolean> => Promise.resolve(false),
    isBiometricEnabled: (): Promise<boolean> => Promise.resolve(false),
  },
}));

function settingsProps(): ComponentProps<typeof SettingsScreen> {
  return createMock<ComponentProps<typeof SettingsScreen>>({
    navigation: { addListener: () => () => undefined, navigate: jest.fn() },
  });
}

async function mountScreen(): Promise<void> {
  await render(
    <ThemeProvider>
      <IntlProvider locale="en" defaultLocale="en">
        <SettingsScreen {...settingsProps()} />
      </IntlProvider>
    </ThemeProvider>,
  );
}

function answerGet(thresholds: object): void {
  mockGet.mockImplementation((url: string) => {
    if (url === NOTIFICATIONS) {
      return thresholds;
    }

    return Promise.resolve({ data: url === '/accounts' ? [] : PROFILE });
  });
}

beforeEach(() => {
  mockGet.mockReset();
  mockPut.mockReset();
});

describe('Settings over-budget thresholds (REQ-003B)', () => {
  it('shows the saved thresholds and saves a valid edit', async () => {
    answerGet(Promise.resolve({ data: { overBudgetThresholds: [80, 100] } }));
    mockPut.mockResolvedValue({ data: { overBudgetThresholds: [50, 90, 120] } });
    await mountScreen();

    const field = await screen.findByDisplayValue('80, 100');
    await fireEvent.changeText(field, '50, 90, 120');
    await fireEvent.press(screen.getAllByText('Save changes')[1]);

    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledWith(NOTIFICATIONS, { overBudgetThresholds: [50, 90, 120] });
    });
    expect(await screen.findByText('Saved')).toBeOnTheScreen();
  });

  it('rejects an invalid entry without a request', async () => {
    answerGet(Promise.resolve({ data: { overBudgetThresholds: [80, 100] } }));
    await mountScreen();

    const field = await screen.findByDisplayValue('80, 100');
    await fireEvent.changeText(field, '0, 250');
    await fireEvent.press(screen.getAllByText('Save changes')[1]);

    expect(await screen.findByText('Each percentage must be between 1 and 200.')).toBeOnTheScreen();
    expect(mockPut).not.toHaveBeenCalled();
  });

  it('F3: keeps an edit typed while the save is in flight', async () => {
    answerGet(Promise.resolve({ data: { overBudgetThresholds: [80, 100] } }));
    let resolveSave: (value: unknown) => void = () => undefined;
    mockPut.mockReturnValue(new Promise((resolve) => (resolveSave = resolve)));
    await mountScreen();

    const field = await screen.findByDisplayValue('80, 100');
    await fireEvent.changeText(field, '50, 90');
    await fireEvent.press(screen.getAllByText('Save changes')[1]);
    await fireEvent.changeText(screen.getByDisplayValue('50, 90'), '50, 90, 120');
    await act(async () => {
      resolveSave({ data: { overBudgetThresholds: [50, 90] } });
    });

    expect(screen.getByDisplayValue('50, 90, 120')).toBeOnTheScreen();
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('tells a member that only the owner can change it', async () => {
    answerGet(Promise.reject({ response: { status: 403, data: {} } }));
    await mountScreen();

    expect(await screen.findByText('Only the household owner can change this.')).toBeOnTheScreen();
  });
});
