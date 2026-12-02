import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { RegisterScreen } from '../RegisterScreen.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';

const mockPost = spyOnApiClient().post;

function apiError(status: number, code: string): Error & { response: unknown } {
  return Object.assign(new Error(`HTTP ${status}`), {
    response: { status, data: { statusCode: status, code, message: code } },
  });
}

function submit(password: string): void {
  renderWithProviders(<RegisterScreen />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('RegisterScreen errors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the password rule up front and blocks a short password without a request', async () => {
    submit('short');

    expect(
      await screen.findByText('The password must be at least 8 characters.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('maps 409 to the email-in-use message', async () => {
    mockPost.mockRejectedValueOnce(apiError(409, 'email_in_use'));
    submit('long-enough-1');

    expect(
      await screen.findByText('An account with this email already exists.'),
    ).toBeInTheDocument();
  });

  it('maps a 400 from the API to a validation message', async () => {
    mockPost.mockRejectedValueOnce(apiError(400, 'validation_failed'));
    submit('long-enough-1');

    expect(
      await screen.findByText(/Check the email address and use a password of at least 8/),
    ).toBeInTheDocument();
  });

  it('maps 429 to the too-many-attempts message', async () => {
    mockPost.mockRejectedValueOnce(apiError(429, 'too_many_requests'));
    submit('long-enough-1');

    expect(await screen.findByText(/Too many attempts/)).toBeInTheDocument();
  });

  it('keeps the generic message for other failures', async () => {
    mockPost.mockRejectedValueOnce(apiError(500, 'internal'));
    submit('long-enough-1');

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('shows the check-your-email screen after registering and resends the link', async () => {
    mockPost.mockResolvedValue({ status: 201, data: {}, headers: {} });
    submit('long-enough-1');

    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByText(/We sent a verification link to a@b\.c/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Resend the email' }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenLastCalledWith('/auth/verify-email/resend', { email: 'a@b.c' });
    });
    expect(await screen.findByText(/we sent a new link/)).toBeInTheDocument();
  });

  it('says so when the resend is rate limited', async () => {
    mockPost
      .mockResolvedValueOnce({ status: 201, data: {}, headers: {} })
      .mockRejectedValueOnce(apiError(429, 'too_many_requests'));
    submit('long-enough-1');

    fireEvent.click(await screen.findByRole('button', { name: 'Resend the email' }));

    expect(await screen.findByText(/Too many attempts/)).toBeInTheDocument();
  });

  it('tells the user when the resend fails for another reason', async () => {
    mockPost
      .mockResolvedValueOnce({ status: 201, data: {}, headers: {} })
      .mockRejectedValueOnce(apiError(500, 'internal'));
    submit('long-enough-1');

    fireEvent.click(await screen.findByRole('button', { name: 'Resend the email' }));

    expect(await screen.findByText(/We could not send the email/)).toBeInTheDocument();
    expect(screen.queryByText(/Too many attempts/)).not.toBeInTheDocument();
  });
});
