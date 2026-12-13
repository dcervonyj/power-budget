import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../../../App.js';
import { LoginView, type LoginViewProps } from '../../auth/LoginView.js';
import { RegisterView } from '../../auth/RegisterView.js';
import { SettingsView } from '../../settings/SettingsView.js';

function withProviders(node: React.ReactNode, path = '/'): React.JSX.Element {
  return (
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
    </IntlProvider>
  );
}

function loginProps(): LoginViewProps {
  return {
    email: '',
    password: '',
    totp: '',
    showTotp: false,
    loading: false,
    error: null,
    onEmailChange: () => undefined,
    onPasswordChange: () => undefined,
    onTotpChange: () => undefined,
    onSubmit: () => undefined,
  };
}

describe('privacy policy', () => {
  it('renders at /privacy without any session', async () => {
    render(withProviders(<App />, '/privacy'));

    expect(await screen.findByTestId('privacy-policy')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeTruthy();
    expect(screen.getByText(/4 December 2026/)).toBeTruthy();
    expect(screen.getAllByText(/Enable Banking/).length).toBeGreaterThan(0);
  });

  it('is linked from the sign-in screen', () => {
    render(withProviders(<LoginView {...loginProps()} />));

    expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
  });

  it('is linked from the sign-up screen', () => {
    render(
      withProviders(
        <RegisterView
          email=""
          password=""
          loading={false}
          error={null}
          onEmailChange={() => undefined}
          onPasswordChange={() => undefined}
          onSubmit={() => undefined}
        />,
      ),
    );

    expect(screen.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
  });

  it('is linked from Settings', () => {
    render(
      withProviders(
        <SettingsView signingOut={false} onSignOut={() => undefined}>
          <div />
        </SettingsView>,
      ),
    );

    expect(screen.getByTestId('settings-privacy-link').getAttribute('href')).toBe('/privacy');
  });
});
