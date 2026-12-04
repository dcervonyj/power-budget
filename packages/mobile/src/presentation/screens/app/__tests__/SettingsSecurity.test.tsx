import React from 'react';
import type { ComponentProps } from 'react';
import { Pressable as MockPressable, Text as MockText } from 'react-native';
import { createMock } from '@golevelup/ts-jest';
import { IntlProvider } from 'react-intl';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme/index.js';
import { MESSAGES } from '../../../glass/atoms/__tests__/glassTestUtils.js';
import settingsEn from '../../../../../assets/locales/en/settings.json';
import { SettingsScreen } from '../SettingsScreen.js';
import { AppTotpEnrollmentScreen } from '../AppTotpEnrollmentScreen.js';

const mockGet = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../../theme/useMotion.js', () => ({
  useReducedMotion: (): boolean => true,
  useLoopsEnabled: (): boolean => false,
  useAppActive: (): boolean => true,
}));
jest.mock('../../../../infrastructure/index.js', () => ({
  apiClient: {
    get: (url: string): Promise<unknown> => mockGet(url),
    patch: jest.fn(),
    signOut: jest.fn(),
  },
  biometricUnlockService: {
    canUseBiometrics: (): Promise<boolean> => Promise.resolve(false),
    isBiometricEnabled: (): Promise<boolean> => Promise.resolve(false),
  },
}));
jest.mock('../../auth/TotpEnrollmentContainer.js', () => ({
  TotpEnrollmentContainer: ({ onDone }: { onDone: () => void }): React.JSX.Element => (
    <MockPressable accessibilityRole="button" onPress={onDone}>
      <MockText>finish enrolment</MockText>
    </MockPressable>
  ),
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
  householdId: null,
};

/** `GET /auth/totp/status` (TotpStatusDto), as the AuthController answers. */
function answer(totpEnabled: boolean): (url: string) => Promise<unknown> {
  return (url) => {
    if (url === '/auth/totp/status') {
      return Promise.resolve({ status: 200, headers: {}, data: { enabled: totpEnabled } });
    }
    if (url === '/users/me') {
      return Promise.resolve({ status: 200, headers: {}, data: PROFILE });
    }

    return Promise.reject(new Error(`unexpected ${url}`));
  };
}

function deferredStatus(): {
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
} {
  const handlers: { resolve: (value: unknown) => void; reject: (reason: unknown) => void } = {
    resolve: ignore,
    reject: ignore,
  };
  const promise = new Promise<unknown>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });

  return {
    promise,
    resolve: (value) => {
      handlers.resolve(value);
    },
    reject: (reason) => {
      handlers.reject(reason);
    },
  };
}

function ignore(): void {
  // Replaced by the promise executor, which runs synchronously.
}

/** The first status read is the slow `stale` one; every later read answers "on". */
function slowFirstStatus(stale: Promise<unknown>): (url: string) => Promise<unknown> {
  const state = { statusCalls: 0 };

  return (url) => {
    if (url === '/auth/totp/status') {
      state.statusCalls += 1;

      return state.statusCalls === 1 ? stale : answer(true)(url);
    }

    return answer(true)(url);
  };
}

async function renderSettings(navigation: { addListener: jest.Mock; navigate: jest.Mock }) {
  return await render(
    <ThemeProvider>
      <IntlProvider locale="en" messages={{ ...MESSAGES.en, ...settingsEn }}>
        <SettingsScreen {...createMock<ComponentProps<typeof SettingsScreen>>({ navigation })} />
      </IntlProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  mockGet.mockReset();
});

describe('Settings Security (mobile)', () => {
  it('shows status off and a button that opens the enrolment, returning to Settings', async () => {
    mockGet.mockImplementation(answer(false));
    const navigation = { addListener: jest.fn(() => () => undefined), navigate: jest.fn() };
    await renderSettings(navigation);

    expect(await screen.findByText('Status: off')).toBeTruthy();
    expect(mockGet).toHaveBeenCalledWith('/auth/totp/status');
    await fireEvent.press(screen.getByText('Set up two-factor authentication'));

    expect(navigation.navigate).toHaveBeenCalledWith('TotpEnrollment', { returnTo: 'Settings' });
  });

  it('shows status on without the set-up button after the screen regains focus', async () => {
    mockGet.mockImplementation(answer(false));
    const navigation = { addListener: jest.fn(() => () => undefined), navigate: jest.fn() };
    await renderSettings(navigation);
    expect(await screen.findByText('Status: off')).toBeTruthy();

    mockGet.mockImplementation(answer(true));
    const focus = navigation.addListener.mock.calls[0]?.[1];
    await act(async () => {
      focus?.();
    });

    await waitFor(() => {
      expect(screen.getByText('Status: on')).toBeTruthy();
    });
    expect(screen.queryByText('Set up two-factor authentication')).toBeNull();
  });

  it('keeps the newer status when an older slower request resolves after it', async () => {
    const stale = deferredStatus();
    mockGet.mockImplementation(slowFirstStatus(stale.promise));
    const navigation = { addListener: jest.fn(() => () => undefined), navigate: jest.fn() };
    await renderSettings(navigation);
    const focus = navigation.addListener.mock.calls[0]?.[1];
    await act(async () => {
      focus?.();
    });
    expect(await screen.findByText('Status: on')).toBeTruthy();

    await act(async () => {
      stale.resolve({ status: 200, headers: {}, data: { enabled: false } });
    });

    expect(screen.getByText('Status: on')).toBeTruthy();
  });

  it('ignores a failure of an older request after a newer one succeeded', async () => {
    const stale = deferredStatus();
    mockGet.mockImplementation(slowFirstStatus(stale.promise));
    const navigation = { addListener: jest.fn(() => () => undefined), navigate: jest.fn() };
    await renderSettings(navigation);
    const focus = navigation.addListener.mock.calls[0]?.[1];
    await act(async () => {
      focus?.();
    });
    expect(await screen.findByText('Status: on')).toBeTruthy();

    await act(async () => {
      stale.reject(new Error('offline'));
    });

    expect(screen.getByText('Status: on')).toBeTruthy();
    expect(screen.queryByText('Could not load the two-factor authentication status.')).toBeNull();
  });

  it('shows an error with a retry when the status cannot be loaded', async () => {
    mockGet.mockImplementation((url: string) =>
      url === '/auth/totp/status' ? Promise.reject(new Error('offline')) : answer(false)(url),
    );
    const navigation = { addListener: jest.fn(() => () => undefined), navigate: jest.fn() };
    await renderSettings(navigation);

    expect(
      await screen.findByText('Could not load the two-factor authentication status.'),
    ).toBeTruthy();
  });
});

describe('the enrolment in the logged-in stack returns the user', () => {
  async function finish(returnTo: 'Settings' | 'AddBankConnection') {
    const navigation = { popTo: jest.fn(), navigate: jest.fn(), goBack: jest.fn() };
    await render(
      <AppTotpEnrollmentScreen
        {...createMock<ComponentProps<typeof AppTotpEnrollmentScreen>>({
          navigation,
          route: { params: { returnTo } },
        })}
      />,
    );
    await fireEvent.press(screen.getByText('finish enrolment'));

    return navigation;
  }

  it('goes back to the Settings tab', async () => {
    const navigation = await finish('Settings');

    expect(navigation.popTo).toHaveBeenCalledWith('Tabs', { screen: 'Settings' });
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('goes back to the bank connection screen', async () => {
    const navigation = await finish('AddBankConnection');

    expect(navigation.popTo).toHaveBeenCalledWith('AddBankConnection');
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});
