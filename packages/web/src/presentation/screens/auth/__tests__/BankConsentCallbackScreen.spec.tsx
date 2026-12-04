import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { darkTheme } from '@power-budget/design-tokens';
import { ThemeProvider } from '../../../components/ThemeContext.js';
import { BankConsentCallbackScreen } from '../BankConsentCallbackScreen.js';
import { returnToApp } from '../../../../application/bank/consentRedirect.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';

vi.mock('../../../../application/bank/consentRedirect.js', async (importActual) => ({
  ...(await importActual<typeof import('../../../../application/bank/consentRedirect.js')>()),
  returnToApp: vi.fn(),
}));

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
    vi.mocked(returnToApp).mockClear();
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

  describe('a consent the mobile app started', () => {
    const MOBILE_STATE = `${PKO}.m~n1.mac1`;

    it('hands the code and state to the app and does not call the API', async () => {
      renderAt(`/bank/consent/callback?code=abc&state=${MOBILE_STATE}`);

      await waitFor(() => {
        expect(returnToApp).toHaveBeenCalledWith(
          `powerbudget://bank/consent/callback?status=ok&code=abc&state=${PKO}.m%7En1.mac1`,
        );
      });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it.each([
      ['the bank reports an error', `?error=access_denied&state=${MOBILE_STATE}`],
      ['code is missing', `?state=${MOBILE_STATE}`],
    ])('returns status=error to the app when %s', async (_name, query) => {
      renderAt(`/bank/consent/callback${query}`);

      await waitFor(() => {
        expect(returnToApp).toHaveBeenCalledWith(
          'powerbudget://bank/consent/callback?status=error',
        );
      });
      expect(mockGet).not.toHaveBeenCalled();
    });
  });
});
