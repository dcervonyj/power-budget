import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { darkTheme } from '@power-budget/design-tokens';
import { ThemeProvider } from '../../../components/ThemeContext.js';
import { LoginScreen } from '../LoginScreen.js';
import { CHALLENGE_REFRESH_MS } from '../GoogleSignInButton.js';
import { tokenStore } from '../../../../composition.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';
import type {
  GoogleCredentialResponse,
  GoogleIdInitOptions,
} from '../../../../infrastructure/security/googleIdentity.js';

const api = spyOnApiClient();
const setTokens = vi.spyOn(tokenStore, 'setTokens');

const CLIENT_ID = '123-abc.apps.googleusercontent.com';

function apiError(status: number, code: string): Error & { response: unknown } {
  return Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: { statusCode: status, code, message: code } },
  });
}

interface FakeGoogle {
  readonly initialize: ReturnType<typeof vi.fn<(options: GoogleIdInitOptions) => void>>;
  readonly renderButton: ReturnType<typeof vi.fn>;
}

function installFakeGoogle(): FakeGoogle {
  const fake: FakeGoogle = { initialize: vi.fn(), renderButton: vi.fn() };
  Reflect.set(window, 'google', { accounts: { id: fake } });

  return fake;
}

function mockGoogleConfig(enabled: boolean): void {
  api.get.mockResolvedValue({
    status: 200,
    data: enabled ? { enabled: true, clientId: CLIENT_ID } : { enabled: false, clientId: null },
    headers: {},
  });
  api.post.mockResolvedValue({ status: 200, data: { nonce: 'server-nonce' }, headers: {} });
}

function renderLogin(): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <ThemeProvider theme={darkTheme}>
        <MemoryRouter>
          <LoginScreen />
        </MemoryRouter>
      </ThemeProvider>
    </IntlProvider>,
  );
}

describe('Login: Continue with Google', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setTokens.mockResolvedValue(undefined);
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'google');
  });

  it('shows nothing about Google when the API reports it is not configured', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(false);
    renderLogin();

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/auth/google/config');
    });

    expect(screen.queryByTestId('google-signin')).toBeNull();
    expect(google.initialize).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalledWith('/auth/google/nonce', {});
  });

  it('shows nothing when the config request fails', async () => {
    installFakeGoogle();
    api.get.mockRejectedValue(apiError(500, 'internal_server_error'));
    renderLogin();

    await waitFor(() => {
      expect(api.get).toHaveBeenCalled();
    });

    expect(screen.queryByTestId('google-signin')).toBeNull();
  });

  it('renders the Google button with the server nonce when configured', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(true);
    renderLogin();

    expect(await screen.findByTestId('google-signin')).toBeTruthy();
    await waitFor(() => {
      expect(google.renderButton).toHaveBeenCalledOnce();
    });
    expect(google.initialize.mock.calls[0]?.[0]).toMatchObject({
      client_id: CLIENT_ID,
      nonce: 'server-nonce',
    });
  });

  it('posts the Google credential to /auth/google and stores the tokens', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(true);
    renderLogin();
    await waitFor(() => {
      expect(google.initialize).toHaveBeenCalled();
    });
    api.post.mockResolvedValueOnce({
      status: 201,
      data: { accessToken: 'a', refreshToken: 'r' },
      headers: {},
    });

    const options = google.initialize.mock.calls[0]?.[0];
    const response: GoogleCredentialResponse = { credential: 'google-id-token' };
    options?.callback(response);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/auth/google', { idToken: 'google-id-token' });
    });
    await waitFor(() => {
      expect(setTokens).toHaveBeenCalledWith('a', 'r');
    });
  });

  it('asks for the authenticator code and resends the same Google token with it', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(true);
    renderLogin();
    await waitFor(() => {
      expect(google.initialize).toHaveBeenCalled();
    });
    api.post.mockRejectedValueOnce(apiError(403, 'requires_totp'));

    google.initialize.mock.calls[0]?.[0].callback({ credential: 'google-id-token' });
    const totp = await screen.findByLabelText('Authenticator code');
    api.post.mockResolvedValueOnce({
      status: 201,
      data: { accessToken: 'a', refreshToken: 'r' },
      headers: {},
    });
    fireEvent.change(totp, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/auth/google', {
        idToken: 'google-id-token',
        totp: '123456',
      });
    });
  });

  it('explains an unverified password account instead of a generic error', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(true);
    renderLogin();
    await waitFor(() => {
      expect(google.initialize).toHaveBeenCalled();
    });
    api.post.mockRejectedValueOnce(apiError(409, 'google_account_link_unverified'));

    google.initialize.mock.calls[0]?.[0].callback({ credential: 'google-id-token' });

    expect(
      await screen.findByText(
        'An account with this email already exists. Log in with your password.',
      ),
    ).toBeTruthy();
  });

  it('keeps the Google token after a wrong authenticator code so the corrected code retries it', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(true);
    renderLogin();
    await waitFor(() => {
      expect(google.initialize).toHaveBeenCalled();
    });
    api.post.mockRejectedValueOnce(apiError(403, 'requires_totp'));
    google.initialize.mock.calls[0]?.[0].callback({ credential: 'google-id-token' });
    const totp = await screen.findByLabelText('Authenticator code');
    api.post.mockRejectedValueOnce(apiError(401, 'totp_invalid'));
    fireEvent.change(totp, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/auth/google', {
        idToken: 'google-id-token',
        totp: '000000',
      });
    });
    api.post.mockResolvedValueOnce({
      status: 201,
      data: { accessToken: 'a', refreshToken: 'r' },
      headers: {},
    });

    fireEvent.change(await screen.findByLabelText('Authenticator code'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/auth/google', {
        idToken: 'google-id-token',
        totp: '123456',
      });
    });
    expect(api.post).not.toHaveBeenCalledWith('/auth/login', expect.anything());
  });

  it('fetches a fresh nonce before the old one expires', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const google = installFakeGoogle();
      mockGoogleConfig(true);
      renderLogin();
      await waitFor(() => {
        expect(google.initialize).toHaveBeenCalledTimes(1);
      });
      api.post.mockResolvedValue({ status: 200, data: { nonce: 'second-nonce' }, headers: {} });

      await vi.advanceTimersByTimeAsync(CHALLENGE_REFRESH_MS + 1000);

      await waitFor(() => {
        expect(google.initialize.mock.calls.at(-1)?.[0]).toMatchObject({ nonce: 'second-nonce' });
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('disables the button and renews the nonce when a suspended tab wakes past expiry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const google = installFakeGoogle();
      mockGoogleConfig(true);
      renderLogin();
      await waitFor(() => {
        expect(google.initialize).toHaveBeenCalledTimes(1);
      });
      const gate = { release: (): void => undefined };
      api.post.mockImplementation(
        () =>
          new Promise((resolve) => {
            gate.release = (): void => {
              resolve({ status: 200, data: { nonce: 'woke-nonce' }, headers: {} });
            };
          }),
      );

      // The clock jumps past the expiry without the refresh timer ever firing.
      vi.setSystemTime(Date.now() + CHALLENGE_REFRESH_MS + 60_000);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      // While renewing there is no Google button at all (nothing to click or tab to).
      await waitFor(() => {
        expect(screen.getByTestId('google-signin').children).toHaveLength(1);
      });
      expect(google.renderButton).toHaveBeenCalledTimes(1);
      act(() => {
        gate.release();
      });
      await waitFor(() => {
        expect(google.initialize.mock.calls.at(-1)?.[0]).toMatchObject({ nonce: 'woke-nonce' });
      });
      await waitFor(() => {
        expect(screen.getByTestId('google-signin').children).toHaveLength(2);
      });
      expect(google.renderButton).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the tap-again message and renders the button with a new nonce when the API says the nonce expired', async () => {
    const google = installFakeGoogle();
    mockGoogleConfig(true);
    renderLogin();
    await waitFor(() => {
      expect(google.initialize).toHaveBeenCalledTimes(1);
    });
    api.post.mockRejectedValueOnce(apiError(400, 'google_challenge_expired'));
    api.post.mockResolvedValue({ status: 200, data: { nonce: 'renewed-nonce' }, headers: {} });

    google.initialize.mock.calls[0]?.[0].callback({ credential: 'stale-token' });

    expect(
      await screen.findByText('The Google sign-in timed out. Please tap Google again.'),
    ).toBeTruthy();
    await waitFor(() => {
      expect(google.initialize.mock.calls.at(-1)?.[0]).toMatchObject({ nonce: 'renewed-nonce' });
    });
    await waitFor(() => {
      expect(google.renderButton.mock.calls.length).toBeGreaterThan(1);
    });
    expect(screen.getByTestId('google-signin').children).toHaveLength(2);
    expect(screen.queryByText('Something went wrong. Please try again.')).toBeNull();
  });
});
