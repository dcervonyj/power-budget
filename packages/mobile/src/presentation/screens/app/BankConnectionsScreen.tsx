import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { bankConnectionsStore } from '../../../infrastructure/index.js';
import type { AppStackScreenProps } from '../../navigation/types.js';
import { BankConnectionsView } from './bank/BankConnectionsView.js';

/** Bank connections: loads the list and sends Add to the catalogue screen. */
export function BankConnectionsScreen({
  navigation,
}: AppStackScreenProps<'BankConnections'>): React.JSX.Element {
  return (
    <BankConnectionsContainer
      onAdd={() => {
        navigation.navigate('AddBankConnection');
      }}
    />
  );
}

const BankConnectionsContainer = observer(function BankConnectionsContainer({
  onAdd,
}: {
  readonly onAdd: () => void;
}): React.JSX.Element {
  useEffect(() => {
    void bankConnectionsStore.loadConnections();
  }, []);

  return (
    <BankConnectionsView
      status={bankConnectionsStore.connectionsStatus}
      connections={bankConnectionsStore.connections}
      outcome={bankConnectionsStore.outcome}
      refreshingIds={bankConnectionsStore.refreshingIds}
      refreshFailed={bankConnectionsStore.failedRefreshId !== null}
      onRetryRefresh={() => {
        const id = bankConnectionsStore.failedRefreshId;
        if (id !== null) {
          void bankConnectionsStore.refresh(id);
        }
      }}
      connecting={bankConnectionsStore.connecting}
      onReconnect={(row) => {
        void bankConnectionsStore.reconnect(row);
      }}
      onRefresh={(id) => {
        void bankConnectionsStore.refresh(id);
      }}
      onAdd={() => {
        bankConnectionsStore.dismissOutcome();
        onAdd();
      }}
      onRetry={() => {
        void bankConnectionsStore.loadConnections();
      }}
      onDismissOutcome={() => {
        bankConnectionsStore.dismissOutcome();
      }}
    />
  );
});
