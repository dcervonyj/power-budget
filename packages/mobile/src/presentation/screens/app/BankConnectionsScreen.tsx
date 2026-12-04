import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { bankConnectionsStore } from '../../../infrastructure/index.js';
import type { AppStackScreenProps } from '../../navigation/types.js';
import { BankConnectionsView } from './bank/BankConnectionsView.js';
import { useNow } from './bank/useNow.js';

/** Bank connections: loads the list and sends Add to the catalogue screen. */
export function BankConnectionsScreen({
  navigation,
}: AppStackScreenProps<'BankConnections'>): React.JSX.Element {
  return (
    <BankConnectionsContainer
      onAdd={() => {
        navigation.navigate('AddBankConnection');
      }}
      onSetUpTotp={() => {
        navigation.navigate('TotpEnrollment', { returnTo: 'AddBankConnection' });
      }}
    />
  );
}

const BankConnectionsContainer = observer(function BankConnectionsContainer({
  onAdd,
  onSetUpTotp,
}: {
  readonly onAdd: () => void;
  readonly onSetUpTotp: () => void;
}): React.JSX.Element {
  useEffect(() => {
    void bankConnectionsStore.loadConnections();

    // Leaving the screen closes the notice, so coming back does not show an old result again.
    return () => {
      bankConnectionsStore.dismissOutcome();
    };
  }, []);

  const now = useNow(bankConnectionsStore.connections.map((row) => row.expiresAt));

  return (
    <BankConnectionsView
      status={bankConnectionsStore.connectionsStatus}
      connections={bankConnectionsStore.connections}
      now={now}
      outcome={bankConnectionsStore.outcome}
      outcomeBankName={bankConnectionsStore.outcomeBankName}
      refreshingIds={bankConnectionsStore.refreshingIds}
      refreshFailedId={bankConnectionsStore.failedRefreshId}
      onRetryRefresh={() => {
        const id = bankConnectionsStore.failedRefreshId;
        if (id !== null) {
          void bankConnectionsStore.refresh(id);
        }
      }}
      connecting={bankConnectionsStore.connecting}
      completing={bankConnectionsStore.completing}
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
      onRetryConsent={
        bankConnectionsStore.lastBank === null
          ? undefined
          : () => {
              void bankConnectionsStore.retryConsent();
            }
      }
      onSetUpTotp={onSetUpTotp}
      onDismissOutcome={() => {
        bankConnectionsStore.dismissOutcome();
      }}
    />
  );
});
