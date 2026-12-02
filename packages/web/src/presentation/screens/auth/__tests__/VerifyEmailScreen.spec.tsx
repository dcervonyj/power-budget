import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { darkTheme } from '@power-budget/design-tokens';
import { ThemeProvider } from '../../../components/ThemeContext.js';
import { VerifyEmailScreen } from '../VerifyEmailScreen.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';

const mockPost = spyOnApiClient().post;

function apiError(status: number, code: string): Error & { response: unknown } {
  return Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: { statusCode: status, code, message: code } },
  });
}

function renderAt(path: string): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <ThemeProvider theme={darkTheme}>
        <MemoryRouter initialEntries={[path]}>
          <VerifyEmailScreen />
        </MemoryRouter>
      </ThemeProvider>
    </IntlProvider>,
  );
}

describe('VerifyEmailScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('posts the token once and shows the verified message with a login link', async () => {
    mockPost.mockResolvedValueOnce({ status: 204, data: {}, headers: {} });
    renderAt('/auth/verify-email?token=abc');

    expect(
      await screen.findByText('Your email is verified. You can log in now.'),
    ).toBeInTheDocument();
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith('/auth/verify-email', { token: 'abc' });
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('shows the expired message on 410 and lets the user request a new link', async () => {
    mockPost
      .mockRejectedValueOnce(apiError(410, 'verification_token_invalid'))
      .mockResolvedValueOnce({ status: 204, data: {}, headers: {} });
    renderAt('/auth/verify-email?token=old');

    expect(await screen.findByText(/expired or was already used/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resend the email' }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenLastCalledWith('/auth/verify-email/resend', { email: 'a@b.c' });
    });
    expect(await screen.findByText(/we sent a new link/)).toBeInTheDocument();
  });

  it('treats a missing token like an expired link without calling the API', () => {
    renderAt('/auth/verify-email');

    expect(screen.getByText(/expired or was already used/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('shows a generic error for a server failure', async () => {
    mockPost.mockRejectedValueOnce(apiError(500, 'internal'));
    renderAt('/auth/verify-email?token=abc');

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });
});
