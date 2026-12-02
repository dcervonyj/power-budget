import React from 'react';
import { View } from 'react-native';
import type { Bank, BankConnectionRow } from '../../../../application/bank/BankConnectionsStore.js';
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

const BANKS: Bank[] = [
  { id: 'PL:PKO Bank Polski', name: 'PKO Bank Polski', provider: 'enable_banking' },
  { id: 'PL:mBank', name: 'mBank', provider: 'enable_banking' },
  { id: 'PL:ING Bank Śląski', name: 'ING Bank Śląski', provider: 'enable_banking' },
];

const LIST: BankConnectionsViewProps = {
  status: 'ready',
  connections: ROWS,
  outcome: null,
  refreshingIds: [],
  refreshFailed: false,
  onRetryRefresh: noop,
  connecting: false,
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
  outcome: null,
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

function noop(): void {}
