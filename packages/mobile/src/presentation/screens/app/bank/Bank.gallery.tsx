import React from 'react';
import { IntlProvider } from 'react-intl';
import { View } from 'react-native';
import type { Bank, BankConnectionRow } from '../../../../application/bank/BankConnectionsStore.js';
import banksUk from '../../../../../assets/locales/uk/banks.json';
import { ShellBackground } from '../../../navigation/ShellBackground.js';
import { makeStyles } from '../../../theme/index.js';
import { AddBankView } from './AddBankView.js';
import type { AddBankViewProps } from './AddBankView.js';
import { BankConnectionsView } from './BankConnectionsView.js';
import type { BankConnectionsViewProps } from './BankConnectionsView.js';

const useStyles = makeStyles(() => ({ stage: { height: 700, overflow: 'hidden' } }));

const ROWS: BankConnectionRow[] = [
  {
    id: 'a',
    name: 'PKO Bank Polski',
    bankId: 'PL:PKO Bank Polski',
    provider: 'enable_banking',
    status: 'active',
    expiresAt: new Date('2027-03-01T10:00:00Z'),
  },
  {
    id: 'b',
    name: 'mBank',
    bankId: 'PL:mBank',
    provider: 'enable_banking',
    status: 'reconnect_required',
    expiresAt: null,
  },
];

const NOW = new Date('2027-02-20T10:00:00Z');

/** One row of every consent state the card can show. */
const STATES: BankConnectionRow[] = [
  { ...row('a', 'PKO Bank Polski', 'active'), expiresAt: new Date('2027-05-01T00:00:00Z') },
  { ...row('b', 'mBank', 'active'), expiresAt: new Date('2027-02-23T00:00:00Z') },
  { ...row('c', 'ING Bank Śląski', 'expired'), expiresAt: new Date('2027-02-10T00:00:00Z') },
  row('d', 'Santander Bank Polska', 'reconnect_required'),
  row('e', 'Millennium', 'disconnected'),
];

const LONG_NAME_ROW: BankConnectionRow = {
  id: 'long',
  name: 'Powszechna Kasa Oszczędności Bank Polski Spółka Akcyjna Oddział w Łodzi',
  bankId: 'PL:Powszechna Kasa Oszczędności Bank Polski Spółka Akcyjna Oddział w Łodzi',
  provider: 'enable_banking',
  status: 'reconnect_required',
  expiresAt: null,
};

const BANKS: Bank[] = [
  { id: 'PL:PKO Bank Polski', name: 'PKO Bank Polski', provider: 'enable_banking' },
  { id: 'PL:mBank', name: 'mBank', provider: 'enable_banking' },
  { id: 'PL:ING Bank Śląski', name: 'ING Bank Śląski', provider: 'enable_banking' },
];

const LIST: BankConnectionsViewProps = {
  status: 'ready',
  connections: ROWS,
  now: NOW,
  outcome: null,
  outcomeBankName: 'PKO Bank Polski',
  refreshingIds: [],
  refreshFailedId: null,
  onRetryRefresh: noop,
  connecting: false,
  completing: false,
  onReconnect: noop,
  onRefresh: noop,
  onAdd: noop,
  onRetry: noop,
  onDismissOutcome: noop,
};

const ADD: AddBankViewProps = {
  status: 'ready',
  banks: BANKS,
  connecting: false,
  completing: false,
  outcome: null,
  outcomeBankName: 'PKO Bank Polski',
  onPick: noop,
  onRetry: noop,
  onDismissOutcome: noop,
};

function Stage({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const styles = useStyles();

  return (
    <ShellBackground>
      <View style={styles.stage}>{children}</View>
    </ShellBackground>
  );
}

/** Two connections: an active one with its expiry and one that needs a new consent. */
export function BankConnectionsList(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} />
    </Stage>
  );
}

/** No connections yet: the empty state with the Add action. */
export function BankConnectionsEmpty(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} connections={[]} />
    </Stage>
  );
}

/** The list could not be loaded. */
export function BankConnectionsLoadError(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} status="error" connections={[]} />
    </Stage>
  );
}

/** A consent closed before the end. */
export function BankConnectionsCancelled(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} outcome="cancelled" />
    </Stage>
  );
}

/** The catalogue of banks to pick from. */
export function AddBankCatalogue(): React.JSX.Element {
  return (
    <Stage>
      <AddBankView {...ADD} />
    </Stage>
  );
}

/** The catalogue could not be loaded. */
export function AddBankLoadError(): React.JSX.Element {
  return (
    <Stage>
      <AddBankView {...ADD} status="error" banks={[]} />
    </Stage>
  );
}

/** The consent intro: what we read, where the user goes, Continue and Cancel. */
export function AddBankConsentIntro(): React.JSX.Element {
  return (
    <Stage>
      <AddBankView {...ADD} initialPicked={BANKS[0]} />
    </Stage>
  );
}

/** Every consent state the card can show, with the expiry banner for the one ending soon. */
export function BankConnectionStates(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} connections={STATES} />
    </Stage>
  );
}

/** A bank was connected: the quiet success notice with the bank's name. */
export function BankConsentOk(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} outcome="ok" />
    </Stage>
  );
}

/** The consent failed: the error banner with its icon and the word Error. */
export function BankConsentError(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} outcome="error" />
    </Stage>
  );
}

/** A reconnect is open in the browser: what is happening, Add and Refresh off. */
export function BankReconnectOpening(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} connecting />
    </Stage>
  );
}

/** One card is updating: the list stays, the button shows progress. */
export function BankConnectionRefreshing(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} refreshingIds={['a']} />
    </Stage>
  );
}

/** A refresh failed: the banner names the bank, the list stays. */
export function BankConnectionRefreshError(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} refreshFailedId="a" />
    </Stage>
  );
}

/** The first load of the list. */
export function BankConnectionsLoading(): React.JSX.Element {
  return (
    <Stage>
      <BankConnectionsView {...LIST} status="loading" connections={[]} />
    </Stage>
  );
}

/** The bank is opening, then the consent is being completed. */
export function AddBankOpening(): React.JSX.Element {
  return (
    <Stage>
      <AddBankView {...ADD} connecting />
    </Stage>
  );
}

/** The catalogue is loading. */
export function AddBankLoading(): React.JSX.Element {
  return (
    <Stage>
      <AddBankView {...ADD} status="loading" banks={[]} />
    </Stage>
  );
}

/** A search that matches no bank. */
export function AddBankNoMatch(): React.JSX.Element {
  return (
    <Stage>
      <AddBankView {...ADD} initialSearch="zzz" />
    </Stage>
  );
}

/** A long Polish bank name in Ukrainian: the name wraps, the tag and buttons stay whole. */
export function BankLongNameUk(): React.JSX.Element {
  return (
    <IntlProvider locale="uk" messages={banksUk} onError={noop}>
      <Stage>
        <BankConnectionsView
          {...LIST}
          connections={[LONG_NAME_ROW]}
          outcomeBankName={LONG_NAME_ROW.name}
        />
      </Stage>
    </IntlProvider>
  );
}

/** The same long name in the catalogue picker. */
export function AddBankLongNameUk(): React.JSX.Element {
  return (
    <IntlProvider locale="uk" messages={banksUk} onError={noop}>
      <Stage>
        <AddBankView
          {...ADD}
          banks={[
            { id: LONG_NAME_ROW.bankId, name: LONG_NAME_ROW.name, provider: 'enable_banking' },
          ]}
        />
      </Stage>
    </IntlProvider>
  );
}

function row(id: string, name: string, status: BankConnectionRow['status']): BankConnectionRow {
  return { id, name, bankId: `PL:${name}`, provider: 'enable_banking', status, expiresAt: null };
}

function noop(): void {}
