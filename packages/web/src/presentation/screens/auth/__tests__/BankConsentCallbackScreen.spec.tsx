import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { darkTheme } from '@power-budget/design-tokens';
import { ThemeProvider } from '../../../components/ThemeContext.js';
import { BankConsentCallbackScreen } from '../BankConsentCallbackScreen.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';
import {
  pendingConsent,
  rememberPendingConsent,
} from '../../../../application/bank/consentRedirect.js';

const mockGet = spyOnApiClient().get;

function Where(): React.JSX.Element {
  const location = useLocation();

  return <p>{`at ${location.pathname}${location.search}`}</p>;
}

function renderAt(path: string): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <ThemeProvider theme={darkTheme}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/bank/consent/callback" element={<BankConsentCallbackScreen />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </IntlProvider>,
  );
}

describe('BankConsentCallbackScreen', () => {
  beforeEach(() => {
    mockGet.mockClear();
    window.sessionStorage.clear();
  });

  it('completes the remembered connection with the code and state the bank returns', async () => {
    rememberPendingConsent('conn-pko');

    renderAt('/bank/consent/callback?code=abc&state=st%2F1');

    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(
        '/bank-connections/conn-pko/complete?code=abc&state=st%2F1',
      );
    });
    expect(await screen.findByText('at /bank-connections?connected=1')).toBeTruthy();
    expect(pendingConsent()).toBeNull();
  });

  it.each([
    ['the bank reports an error', '?error=access_denied&code=abc&state=s', 'conn-pko'],
    ['code is missing', '?state=s', 'conn-pko'],
    ['state is missing', '?code=abc', 'conn-pko'],
    ['no connection is pending', '?code=abc&state=s', null],
  ])('fails without calling the API when %s', async (_name, query, pending) => {
    if (pending !== null) {
      rememberPendingConsent(pending);
    }

    renderAt(`/bank/consent/callback${query}`);

    expect(await screen.findByText('at /bank-connections?error=consent_failed')).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('fails when the backend refuses the completion', async () => {
    rememberPendingConsent('conn-pko');
    mockGet.mockRejectedValueOnce(new Error('HTTP 404'));

    renderAt('/bank/consent/callback?code=abc&state=s');

    expect(await screen.findByText('at /bank-connections?error=consent_failed')).toBeTruthy();
    expect(pendingConsent()).toBeNull();
  });
});
