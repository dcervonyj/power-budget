import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { bankConnectionsStore } from '../../../infrastructure/index.js';
import type { AppStackParamList } from '../../navigation/types.js';
import { BankConnectionsView } from './bank/BankConnectionsView.js';

type Props = NativeStackScreenProps<AppStackParamList, 'BankConnections'>;

/** Bank connections: loads the list and sends Add to the catalogue screen. */
export const BankConnectionsScreen = observer(function BankConnectionsScreen({
  navigation,
}: Props): React.JSX.Element {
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
        navigation.navigate('AddBankConnection');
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
