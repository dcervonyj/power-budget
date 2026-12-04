import { createMock } from '@golevelup/ts-jest';
import React from 'react';
import type { ComponentProps } from 'react';
import { IntlProvider } from 'react-intl';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { BankCatalogEntryDto, BankConnectionDto } from '@power-budget/shared-app/contract';
import { ThemeProvider } from '../../../theme/index.js';
import { MESSAGES } from '../../../glass/atoms/__tests__/glassTestUtils.js';
import banksEn from '../../../../../assets/locales/en/banks.json';
import { AddBankConnectionScreen } from '../AddBankConnectionScreen.js';
import { BankConnectionsScreen } from '../BankConnectionsScreen.js';
import { bankConnectionsStore } from '../../../../infrastructure/index.js';
import { browser, http } from './bankTestDoubles.js';
import catalogueFixture from './fixtures/bank-api/catalogue.json';
import connectionsFixture from './fixtures/bank-api/connections.json';
import initiateFixture from './fixtures/bank-api/initiate.json';

// The device is far east of UTC, so a date shown in device time would be a day late at the boundary.
process.env.TZ = 'Pacific/Auckland';

jest.mock('../../../../infrastructure/index.js', () => {
  const { BankConnectionsStore } = jest.requireActual(
    '../../../../application/bank/BankConnectionsStore.js',
  );
  const doubles = jest.requireActual('./bankTestDoubles.js');

  return { bankConnectionsStore: new BankConnectionsStore(doubles.http, doubles.browser) };
});
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const PKO_ID = initiateFixture.connectionId;
const STATE = `${PKO_ID}.m~nonce.mac`;
// The captured link comes from the in-memory connector and has no `state`; the real Enable Banking
// one does, and the store checks it against the deep link, so the flow tests use that URL.
const CONSENT_URL = `https://bank.test/consent?state=${encodeURIComponent(STATE)}`;
const INITIATED = { ...initiateFixture, consentUrl: CONSENT_URL };
const RETURN = 'powerbudget://bank/consent/callback';
// Responses captured from the real API (GET /bank-connections and /catalogue, POST /bank-connections
// on the real AppModule); `expiresAt` of the rows is 2027-03-01T10:00Z (PKO), 2027-03-10T10:00Z (mBank), null (ING).
const CATALOGUE: BankCatalogEntryDto[] = (catalogueFixture as BankCatalogEntryDto[]).filter(
  (entry) => entry.provider === 'enable_banking',
);
const FIXTURE_CONNECTIONS = connectionsFixture as BankConnectionDto[];
const FIXTURE_BY_BANK = new Map(FIXTURE_CONNECTIONS.map((row) => [row.bankId, row]));
const PKO_ROW = requireRow('PL:PKO Bank Polski');
const MBANK_ROW = requireRow('PL:mBank');
const ING_ROW = requireRow('PL:ING Bank Śląski');
const PKO_EXPIRES = new Date(PKO_ROW.expiresAt ?? '');

function requireRow(bankId: string): BankConnectionDto {
  const row = FIXTURE_BY_BANK.get(bankId);
  if (row === undefined) {
    throw new Error(`fixture has no ${bankId}`);
  }

  return row;
}

function connection(overrides: Partial<BankConnectionDto>): BankConnectionDto {
  return { ...PKO_ROW, ...overrides };
}

function ok<T>(data: T): Promise<{ status: number; data: T; headers: Record<string, string> }> {
  return Promise.resolve({ status: 200, data, headers: {} });
}

async function renderScreen(element: React.ReactElement) {
  return await render(
    <ThemeProvider>
      <IntlProvider locale="en" messages={{ ...MESSAGES.en, ...banksEn }}>
        {element}
      </IntlProvider>
    </ThemeProvider>,
  );
}

async function listScreen(navigate = jest.fn()) {
  const navigation = { navigate };
  await renderScreen(
    <BankConnectionsScreen
      {...createMock<ComponentProps<typeof BankConnectionsScreen>>({ navigation })}
    />,
  );
}

async function addScreen(navigate = jest.fn()) {
  const navigation = { navigate };
  await renderScreen(
    <AddBankConnectionScreen
      {...createMock<ComponentProps<typeof AddBankConnectionScreen>>({ navigation })}
    />,
  );
}

beforeEach(() => {
  http.get.mockReset();
  http.post.mockReset();
  browser.open.mockReset();
  bankConnectionsStore.resetSession();
});

describe('BankConnectionsScreen', () => {
  it('shows the empty state and opens the add screen from it', async () => {
    http.get.mockReturnValue(ok([]));
    const navigate = jest.fn();
    await listScreen(navigate);

    expect(await screen.findByText('No bank connections yet')).toBeTruthy();
    await fireEvent.press(screen.getByText('Connect a bank'));

    expect(navigate).toHaveBeenCalledWith('AddBankConnection');
  });

  it('lists connections by display name with their status, never by raw id', async () => {
    http.get.mockReturnValue(
      ok([
        connection({}),
        connection({
          id: 'b',
          bankId: 'MBANK_BREXPLPW',
          status: 'reconnect_required',
          expiresAt: null,
        }),
      ]),
    );
    await listScreen();

    expect(await screen.findByText('PKO Bank Polski')).toBeTruthy();
    expect(screen.getByText('mBank')).toBeTruthy();
    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.getByText('Reconnect needed')).toBeTruthy();
    expect(screen.queryByText(/PL:PKO/)).toBeNull();
    expect(screen.queryByText(/MBANK_BREXPLPW/)).toBeNull();
    expect(screen.queryByText(/gocardless/i)).toBeNull();
  });

  it('shows an error with a retry when the list cannot be loaded', async () => {
    http.get.mockRejectedValueOnce(new Error('HTTP 500')).mockReturnValueOnce(ok([connection({})]));
    await listScreen();

    expect(await screen.findByText('Could not load your bank connections.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));

    expect(await screen.findByText('PKO Bank Polski')).toBeTruthy();
  });
});

describe('BankConnectionsScreen actions', () => {
  const ENDED = connection({
    id: 'b',
    bankId: 'PL:mBank',
    status: 'reconnect_required',
    expiresAt: null,
  });

  it('reconnects a connection that needs it through the consent in the system browser', async () => {
    http.get.mockReturnValue(ok([ENDED]));
    http.post.mockReturnValue(ok(INITIATED));
    browser.open.mockResolvedValue({ kind: 'closed' });
    await listScreen();

    await fireEvent.press(await screen.findByText('Reconnect'));

    expect(
      await screen.findByText('You closed the bank page before finishing. Nothing was connected.'),
    ).toBeTruthy();
    expect(http.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PL:mBank',
      redirectUri: 'https://app.power-budget.com/bank/consent/callback',
      client: 'mobile',
    });
  });

  it('retries a failed reconnect from the list screen for the same bank', async () => {
    http.get.mockReturnValue(ok([ENDED]));
    http.post.mockReturnValue(ok(INITIATED));
    browser.open
      .mockResolvedValueOnce({ kind: 'returned', url: `${RETURN}?status=error` })
      .mockResolvedValueOnce({ kind: 'closed' });
    await listScreen();
    await fireEvent.press(await screen.findByText('Reconnect'));
    await fireEvent.press(await screen.findByText('Retry'));

    expect(
      await screen.findByText('You closed the bank page before finishing. Nothing was connected.'),
    ).toBeTruthy();
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenLastCalledWith(
      '/bank-connections',
      expect.objectContaining({ bankId: 'PL:mBank' }),
    );
  });

  it('drops the result of a retried consent that ends after the user switched', async () => {
    http.get.mockReturnValue(ok([ENDED]));
    http.post.mockReturnValue(ok(INITIATED));
    const second = deferred<{ kind: 'returned'; url: string }>();
    browser.open
      .mockResolvedValueOnce({ kind: 'returned', url: `${RETURN}?status=error` })
      .mockReturnValueOnce(second.promise);
    await listScreen();
    await fireEvent.press(await screen.findByText('Reconnect'));
    await fireEvent.press(await screen.findByText('Retry'));
    await waitFor(() => {
      expect(browser.open).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      bankConnectionsStore.resetSession();
    });
    http.get.mockClear();
    await act(async () => {
      second.resolve({
        kind: 'returned',
        url: `${RETURN}?status=ok&code=abc&state=${encodeURIComponent(STATE)}`,
      });
    });

    expect(bankConnectionsStore.outcome).toBeNull();
    expect(bankConnectionsStore.lastBank).toBeNull();
    expect(bankConnectionsStore.connections).toEqual([]);
    expect(http.get).not.toHaveBeenCalledWith(expect.stringContaining('/complete'));
    expect(screen.queryByText('mBank connected.')).toBeNull();
  });

  it('refreshes an active connection and reloads the list', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockReturnValue(ok({ jobId: null }));
    await listScreen();

    await fireEvent.press(await screen.findByText('Refresh now'));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith(`/bank-connections/${PKO_ID}/refresh`, {});
    });
    await waitFor(() => {
      expect(http.get).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText('Could not refresh PKO Bank Polski. Please try again.')).toBeNull();
  });

  it('retries the failed refresh from the error', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockRejectedValueOnce(new Error('HTTP 500')).mockReturnValue(ok({ jobId: null }));
    await listScreen();
    await fireEvent.press(await screen.findByText('Refresh now'));
    await fireEvent.press(await screen.findByText('Retry'));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledTimes(2);
    });
    expect(http.post).toHaveBeenLastCalledWith(`/bank-connections/${PKO_ID}/refresh`, {});
  });

  it('says so when a refresh fails and keeps the list', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockRejectedValue(new Error('HTTP 500'));
    await listScreen();

    await fireEvent.press(await screen.findByText('Refresh now'));

    expect(
      await screen.findByText('Could not refresh PKO Bank Polski. Please try again.'),
    ).toBeTruthy();
    expect(screen.getByText('PKO Bank Polski')).toBeTruthy();
  });
});

describe('BankConnectionsScreen list stays', () => {
  it('keeps the list on screen while a refresh reloads it', async () => {
    const reload = deferred<ReturnType<typeof listOf>>();
    http.get.mockReturnValueOnce(ok([connection({})])).mockReturnValueOnce(reload.promise);
    http.post.mockReturnValue(ok({ jobId: null }));
    await listScreen();
    await fireEvent.press(await screen.findByText('Refresh now'));
    await waitFor(() => {
      expect(http.get).toHaveBeenCalledTimes(2);
    });

    expect(screen.getByText('PKO Bank Polski')).toBeTruthy();
    expect(screen.queryAllByTestId('skeleton')).toHaveLength(0);
    reload.resolve(listOf([connection({}), MBANK_ROW]));

    expect(await screen.findByText('mBank')).toBeTruthy();
  });

  it('keeps the list and shows the load error as a banner when the reload fails', async () => {
    http.get.mockReturnValueOnce(ok([connection({})])).mockRejectedValueOnce(new Error('HTTP 500'));
    http.post.mockReturnValue(ok({ jobId: null }));
    await listScreen();
    await fireEvent.press(await screen.findByText('Refresh now'));

    expect(await screen.findByText('Could not load your bank connections.')).toBeTruthy();
    expect(screen.getByText('PKO Bank Polski')).toBeTruthy();
  });

  it('shows the spinner on the refreshing card, not a list-wide skeleton', async () => {
    const post = deferred<ReturnType<typeof listOf>>();
    http.get.mockReturnValue(ok([connection({})]));
    http.post.mockReturnValue(post.promise);
    await listScreen();
    await fireEvent.press(await screen.findByLabelText('Refresh now: PKO Bank Polski'));

    expect(screen.queryByText('Refresh now')).toBeNull();
    expect(screen.queryAllByTestId('skeleton')).toHaveLength(0);
    expect(screen.getByText('PKO Bank Polski')).toBeTruthy();
    post.resolve(listOf([]));
  });
});

describe('BankConnectionsScreen expiry banner', () => {
  const MINUTE = 60 * 1000;
  const DAY = 24 * 60 * MINUTE;
  const WINDOW_OPENS = PKO_EXPIRES.getTime() - 7 * DAY;

  /** Freezes the clock; timers are faked too, so a test can move time while the screen stays open. */
  function clockAt(ms: number): void {
    jest.useFakeTimers({ now: new Date(ms) });
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('warns for a consent ending in 3 days and reconnects from the banner', async () => {
    clockAt(PKO_EXPIRES.getTime() - 3 * DAY);
    http.get.mockReturnValue(ok([PKO_ROW]));
    http.post.mockReturnValue(ok(INITIATED));
    browser.open.mockResolvedValue({ kind: 'closed' });
    await listScreen();

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 3 days')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Renew access: PKO Bank Polski'));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith(
        '/bank-connections',
        expect.objectContaining({ bankId: 'PL:PKO Bank Polski' }),
      );
    });
  });

  it('shows no banner at exactly 7 days before the end', async () => {
    clockAt(WINDOW_OPENS);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();
    await screen.findByText('Connected');

    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();
  });

  it('shows no banner just before the 7 day threshold', async () => {
    clockAt(WINDOW_OPENS - MINUTE);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();
    await screen.findByText('Connected');

    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();
  });

  it('warns just after the 7 day threshold', async () => {
    clockAt(WINDOW_OPENS + 1);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 7 days')).toBeTruthy();
  });

  it('shows no banner for an expired consent, which keeps its card', async () => {
    clockAt(PKO_EXPIRES.getTime() + MINUTE);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();

    expect(await screen.findByText('Access ended')).toBeTruthy();
    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();
  });

  it('shows no banner when the end date is absent', async () => {
    clockAt(PKO_EXPIRES.getTime());
    http.get.mockReturnValue(ok([ING_ROW]));
    await listScreen();
    await screen.findByText('Connected');

    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();
  });

  it('with several connections warns for the first one ending soon only', async () => {
    const mbankSoon = {
      ...MBANK_ROW,
      expiresAt: new Date(PKO_EXPIRES.getTime() + DAY).toISOString(),
    };
    clockAt(PKO_EXPIRES.getTime() - 2 * DAY);
    http.get.mockReturnValue(ok([ING_ROW, PKO_ROW, mbankSoon]));
    await listScreen();

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 2 days')).toBeTruthy();
    expect(screen.getAllByTestId('bank-expiry-banner')).toHaveLength(1);
    expect(screen.queryByText(/Bank access for mBank/)).toBeNull();
  });

  it('brings the banner up when the renewal window opens while the screen stays open', async () => {
    clockAt(WINDOW_OPENS - MINUTE);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();
    await screen.findByText('Connected');
    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(2 * MINUTE);
    });

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 7 days')).toBeTruthy();
    expect(screen.getByText('Renewal due')).toBeTruthy();
  });

  it('brings the banner up one millisecond after the exact renewal boundary', async () => {
    clockAt(WINDOW_OPENS);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();
    await screen.findByText('Connected');
    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 7 days')).toBeTruthy();
  });

  it('counts the days left down at exactly the whole-day mark while the screen stays open', async () => {
    clockAt(PKO_EXPIRES.getTime() - 2.5 * DAY);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();
    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 3 days')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(0.5 * DAY);
    });

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 2 days')).toBeTruthy();
    expect(screen.getByText(/2 days left/)).toBeTruthy();
  });

  it('reads the clock again when a slow load finishes', async () => {
    clockAt(WINDOW_OPENS - MINUTE);
    const load = deferred<ReturnType<typeof listOf>>();
    http.get.mockReturnValue(load.promise);
    await listScreen();
    await act(async () => {
      jest.advanceTimersByTime(2 * MINUTE);
    });

    await act(async () => {
      load.resolve(listOf([PKO_ROW]));
    });

    expect(await screen.findByText('Bank access for PKO Bank Polski ends in 7 days')).toBeTruthy();
  });

  it('takes the banner down when the access ends while the screen stays open', async () => {
    clockAt(PKO_EXPIRES.getTime() - MINUTE);
    http.get.mockReturnValue(ok([PKO_ROW]));
    await listScreen();
    expect(await screen.findByTestId('bank-expiry-banner')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(2 * MINUTE);
    });

    expect(screen.queryByTestId('bank-expiry-banner')).toBeNull();
    expect(await screen.findByText('Access ended')).toBeTruthy();
  });
});

describe('BankConnectionsScreen statuses', () => {
  const NOW_ISO = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();

  it('shows an expired consent with its end date and Reconnect', async () => {
    http.get.mockReturnValue(
      ok([connection({ status: 'expired', expiresAt: '2027-03-01T23:30:00.000Z' })]),
    );
    await listScreen();

    expect(await screen.findByText('Access ended')).toBeTruthy();
    expect(screen.getByText('Access ended on Mar 1, 2027')).toBeTruthy();
    expect(screen.getByText('Reconnect')).toBeTruthy();
  });

  it('shows a disconnected connection as neutral, without Reconnect or Refresh', async () => {
    http.get.mockReturnValue(ok([connection({ status: 'disconnected', expiresAt: null })]));
    await listScreen();

    expect(await screen.findByText('Disconnected')).toBeTruthy();
    expect(screen.queryByText('Reconnect')).toBeNull();
    expect(screen.queryByText('Refresh now')).toBeNull();
  });

  it('shows a connection that needs a new consent with Reconnect', async () => {
    http.get.mockReturnValue(ok([connection({ status: 'reconnect_required', expiresAt: null })]));
    await listScreen();

    expect(await screen.findByText('Reconnect needed')).toBeTruthy();
    expect(screen.getByLabelText('Reconnect: PKO Bank Polski')).toBeTruthy();
  });

  it('shows a consent that ends within a week as renewal due with the days left', async () => {
    const soon = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
    http.get.mockReturnValue(ok([connection({ expiresAt: soon })]));
    await listScreen();

    expect(await screen.findByText('Renewal due')).toBeTruthy();
    expect(screen.getByText(/days left/)).toBeTruthy();
  });

  it('shows an active consent as connected with its valid-until date', async () => {
    http.get.mockReturnValue(ok([connection({ expiresAt: NOW_ISO })]));
    await listScreen();

    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(screen.getByText(/Access valid until/)).toBeTruthy();
  });

  it('names the bank on each card button for a screen reader', async () => {
    http.get.mockReturnValue(ok([connection({})]));
    await listScreen();

    expect(await screen.findByLabelText('Refresh now: PKO Bank Polski')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'PKO Bank Polski' })).toBeTruthy();
  });
});

describe('AddBankConnectionScreen', () => {
  async function pickBank(name: string): Promise<void> {
    await fireEvent.press(await screen.findByLabelText(`Connect ${name}`));
    await fireEvent.press(await screen.findByLabelText(`Continue to your bank: ${name}`));
  }

  function answerCatalogue(): void {
    http.get.mockImplementation((url: string) =>
      url === '/bank-connections/catalogue' ? ok(CATALOGUE) : ok([connection({})]),
    );
    http.post.mockReturnValue(ok(INITIATED));
  }

  it('shows what is read before the bank opens; the bank opens only on Continue', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'closed' });
    await addScreen();

    await fireEvent.press(await screen.findByLabelText('Connect mBank'));

    expect(await screen.findByText('What we will read')).toBeTruthy();
    expect(screen.getByText('Your accounts and balances')).toBeTruthy();
    expect(screen.getByText('Your transactions, read only')).toBeTruthy();
    expect(screen.getByText('Up to the last 90 days of history')).toBeTruthy();
    expect(
      screen.getByText('You will go to your bank to approve access, then come back here.'),
    ).toBeTruthy();
    expect(screen.getByRole('header', { name: 'mBank' })).toBeTruthy();
    expect(http.post).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByLabelText('Continue to your bank: mBank'));

    await waitFor(() => {
      expect(browser.open).toHaveBeenCalledWith(CONSENT_URL);
    });
  });

  it('cancels the intro back to the catalogue without opening the bank', async () => {
    answerCatalogue();
    await addScreen();
    await fireEvent.press(await screen.findByLabelText('Connect mBank'));

    await fireEvent.press(await screen.findByLabelText('Cancel: mBank'));

    expect(await screen.findByLabelText('Connect PKO BP')).toBeTruthy();
    expect(screen.queryByText('What we will read')).toBeNull();
    expect(http.post).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();
  });

  it('shows an error with a retry when the catalogue cannot be loaded', async () => {
    http.get.mockRejectedValueOnce(new Error('HTTP 500')).mockReturnValueOnce(ok(CATALOGUE));
    await addScreen();

    expect(await screen.findByText('Could not load the list of banks.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));

    expect(await screen.findByText('mBank')).toBeTruthy();
  });

  it('offers no stale banks beneath the error when a reload fails', async () => {
    http.get.mockReturnValueOnce(ok(CATALOGUE)).mockRejectedValueOnce(new Error('HTTP 500'));
    await addScreen();
    await screen.findByText('mBank');

    await bankConnectionsStore.loadCatalogue();

    expect(await screen.findByText('Could not load the list of banks.')).toBeTruthy();
    expect(screen.queryByText('mBank')).toBeNull();
    expect(screen.queryByLabelText('Connect mBank')).toBeNull();
  });

  it('connects a bank: consent in the system browser, completed from the deep link, back to the list', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${encodeURIComponent(STATE)}`,
    });
    const navigate = jest.fn();
    await addScreen(navigate);

    await pickBank('PKO BP');

    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith('BankConnections');
    });
    expect(http.post).toHaveBeenCalledWith('/bank-connections', {
      provider: 'enable_banking',
      bankId: 'PKO_PLPKOPPLPW',
      redirectUri: 'https://app.power-budget.com/bank/consent/callback',
      client: 'mobile',
    });
    expect(browser.open).toHaveBeenCalledWith(CONSENT_URL);
    expect(http.get).toHaveBeenCalledWith(
      `/bank-connections/${PKO_ID}/complete?code=abc&state=${PKO_ID}.m%7Enonce.mac`,
    );
    expect(bankConnectionsStore.connections.map((row) => row.name)).toEqual(['PKO Bank Polski']);
  });

  it('says nothing was connected when the browser is closed before the end', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'closed' });
    const navigate = jest.fn();
    await addScreen(navigate);

    await pickBank('mBank');

    expect(
      await screen.findByText('You closed the bank page before finishing. Nothing was connected.'),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    expect(http.get).not.toHaveBeenCalledWith(expect.stringContaining('/complete'));
  });

  it('shows an error when the bank sends the user back with status=error', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'returned', url: `${RETURN}?status=error` });
    const navigate = jest.fn();
    await addScreen(navigate);

    await pickBank('mBank');

    expect(
      await screen.findByText('The bank connection did not complete. Please try again.'),
    ).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says which bank was connected, in a notice that is not an alert', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${encodeURIComponent(STATE)}`,
    });
    await addScreen();
    await pickBank('PKO BP');

    expect(await screen.findByText('PKO BP connected.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a failed consent as the error banner with the word Error, as the one alert', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'returned', url: `${RETURN}?status=error` });
    await addScreen();
    await pickBank('mBank');

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Error')).toBeTruthy();
    expect(
      screen.getByText('The bank connection did not complete. Please try again.'),
    ).toBeTruthy();
  });

  it('retries a failed consent for the same bank', async () => {
    answerCatalogue();
    browser.open
      .mockResolvedValueOnce({ kind: 'returned', url: `${RETURN}?status=error` })
      .mockResolvedValueOnce({ kind: 'closed' });
    await addScreen();
    await pickBank('mBank');
    await fireEvent.press(await screen.findByText('Retry'));

    await waitFor(() => {
      expect(browser.open).toHaveBeenCalledTimes(2);
    });
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenLastCalledWith(
      '/bank-connections',
      expect.objectContaining({ bankId: 'MBANK_BREXPLPW' }),
    );
    expect(
      await screen.findByText('You closed the bank page before finishing. Nothing was connected.'),
    ).toBeTruthy();
  });

  it('offers no Retry for a failed consent whose bank is not known', async () => {
    answerCatalogue();
    await addScreen();
    await screen.findByText('mBank');
    await act(async () => {
      bankConnectionsStore.outcome = 'error';
    });

    expect(await screen.findByText('Error')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
  });

  it('shows a closed browser as a quiet notice without the Error word or an alert', async () => {
    answerCatalogue();
    browser.open.mockResolvedValue({ kind: 'closed' });
    await addScreen();
    await pickBank('mBank');

    await screen.findByText('You closed the bank page before finishing. Nothing was connected.');
    expect(screen.queryByText('Error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ignores a second tap while the first consent is open', async () => {
    answerCatalogue();
    const open = deferred<{ kind: 'closed' }>();
    browser.open.mockReturnValue(open.promise);
    await addScreen();
    await pickBank('mBank');
    await fireEvent.press(await screen.findByLabelText('Connect PKO BP'));

    expect(http.post).toHaveBeenCalledTimes(1);
    expect(browser.open).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Opening your bank…')).toBeTruthy();
    open.resolve({ kind: 'closed' });
  });

  it('says the connection is being finished once the browser has come back', async () => {
    answerCatalogue();
    const complete = deferred<ReturnType<typeof listOf>>();
    http.get.mockImplementation((url: string) =>
      url === '/bank-connections/catalogue'
        ? ok(CATALOGUE)
        : url.includes('/complete')
          ? complete.promise
          : ok([connection({})]),
    );
    browser.open.mockResolvedValue({
      kind: 'returned',
      url: `${RETURN}?status=ok&code=abc&state=${encodeURIComponent(STATE)}`,
    });
    await addScreen();
    await pickBank('mBank');

    expect(await screen.findByText('Finishing the connection…')).toBeTruthy();
    expect(screen.queryByText('Opening your bank…')).toBeNull();
    complete.resolve(listOf([]));
  });

  it('finds a bank whose name has accents from a search without them', async () => {
    http.get.mockReturnValue(
      ok([...CATALOGUE, { ...CATALOGUE[0], bankId: 'PL:ING', name: 'ING Bank Śląski' }]),
    );
    await addScreen();
    await fireEvent.changeText(await screen.findByPlaceholderText('Search banks'), 'slaski');

    expect(screen.getByText('ING Bank Śląski')).toBeTruthy();
    expect(screen.queryByText('mBank')).toBeNull();
  });
});

function listOf<T>(data: T[]): { status: number; data: T[]; headers: Record<string, string> } {
  return { status: 200, data, headers: {} };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  const state: { resolve: (value: T) => void } = { resolve: () => undefined };
  const promise = new Promise<T>((resolve) => {
    state.resolve = resolve;
  });

  return { promise, resolve: (value) => state.resolve(value) };
}
