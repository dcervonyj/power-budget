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

  function submitPassword(password: string): void {
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
  }

  it('does not post on load: asks for the password, then posts token and password once', async () => {
    mockPost.mockResolvedValueOnce({ status: 204, data: {}, headers: {} });
    renderAt('/auth/verify-email?token=abc');

    expect(screen.getByText(/Enter the password you chose/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    submitPassword('Str0ngPass!');

    expect(
      await screen.findByText('Your email is verified. You can log in now.'),
    ).toBeInTheDocument();
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith('/auth/verify-email', {
      token: 'abc',
      password: 'Str0ngPass!',
    });
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('keeps the form and shows a clear error on a wrong password (401), so the link still works', async () => {
    mockPost
      .mockRejectedValueOnce(apiError(401, 'invalid_credentials'))
      .mockResolvedValueOnce({ status: 204, data: {}, headers: {} });
    renderAt('/auth/verify-email?token=abc');

    submitPassword('wrong');

    expect(await screen.findByText('That password is not right. Try again.')).toBeInTheDocument();
    submitPassword('right');
    expect(
      await screen.findByText('Your email is verified. You can log in now.'),
    ).toBeInTheDocument();
    expect(mockPost).toHaveBeenLastCalledWith('/auth/verify-email', {
      token: 'abc',
      password: 'right',
    });
  });

  it('shows the expired message on 410 and lets the user request a new link', async () => {
    mockPost
      .mockRejectedValueOnce(apiError(410, 'email_verification_expired'))
      .mockResolvedValueOnce({ status: 204, data: {}, headers: {} });
    renderAt('/auth/verify-email?token=old');
    submitPassword('pw');

    expect(await screen.findByText(/expired or was already used/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resend the email' }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenLastCalledWith('/auth/verify-email/resend', { email: 'a@b.c' });
    });
    expect(await screen.findByText(/we sent a new link/)).toBeInTheDocument();
  });

  it('tells the user when resending fails for a reason other than the rate limit', async () => {
    mockPost
      .mockRejectedValueOnce(apiError(410, 'email_verification_expired'))
      .mockRejectedValueOnce(apiError(500, 'internal'));
    renderAt('/auth/verify-email?token=old');
    submitPassword('pw');
    await screen.findByText(/expired or was already used/);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resend the email' }));

    expect(await screen.findByText(/We could not send the email/)).toBeInTheDocument();
  });

  it('treats a missing token like an expired link without calling the API', () => {
    renderAt('/auth/verify-email');

    expect(screen.getByText(/expired or was already used/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('shows a generic error for a server failure', async () => {
    mockPost.mockRejectedValueOnce(apiError(500, 'internal'));
    renderAt('/auth/verify-email?token=abc');
    submitPassword('pw');

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });
});
