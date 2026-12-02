import React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { darkTheme } from '@power-budget/design-tokens';
import { ThemeProvider } from '../../../components/ThemeContext.js';
import { BankConsentCallbackScreen } from '../BankConsentCallbackScreen.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';

const PKO = '01900000-0000-7000-8000-000000000001';
const MBANK = '01900000-0000-7000-8000-000000000002';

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
  });

  it('completes the connection named by the state the bank returns', async () => {
    renderAt(`/bank/consent/callback?code=abc&state=${PKO}.n1.m1`);

    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(
        `/bank-connections/${PKO}/complete?code=abc&state=${PKO}.n1.m1`,
      );
    });
    expect(await screen.findByText('at /bank-connections?connected=1')).toBeTruthy();
  });

  it('completes the connection of each callback when two consents were started in one tab', async () => {
    renderAt(`/bank/consent/callback?code=a&state=${PKO}.n1.m1`);
    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(
        `/bank-connections/${PKO}/complete?code=a&state=${PKO}.n1.m1`,
      );
    });

    cleanup();
    renderAt(`/bank/consent/callback?code=b&state=${MBANK}.n2.m2`);
    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(
        `/bank-connections/${MBANK}/complete?code=b&state=${MBANK}.n2.m2`,
      );
    });
  });

  it.each([
    ['the bank reports an error', `?error=access_denied&code=abc&state=${PKO}.n.m`],
    ['code is missing', `?state=${PKO}.n.m`],
    ['state is missing', '?code=abc'],
    ['state names no connection', '?code=abc&state=garbage'],
  ])('fails without calling the API when %s', async (_name, query) => {
    renderAt(`/bank/consent/callback${query}`);

    expect(await screen.findByText('at /bank-connections?error=consent_failed')).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('fails when the backend refuses the completion', async () => {
    mockGet.mockRejectedValueOnce(new Error('HTTP 404'));

    renderAt(`/bank/consent/callback?code=abc&state=${PKO}.n.m`);

    expect(await screen.findByText('at /bank-connections?error=consent_failed')).toBeTruthy();
  });
});
