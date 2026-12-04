import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import type { Bank } from '../../../application/bank/BankConnectionsStore.js';
import { bankConnectionsStore } from '../../../infrastructure/index.js';
import type { AppStackScreenProps } from '../../navigation/types.js';
import { AddBankView } from './bank/AddBankView.js';

/** Add a bank: the catalogue, then the consent in the system browser; back to the list when done. */
export function AddBankConnectionScreen({
  navigation,
}: AppStackScreenProps<'AddBankConnection'>): React.JSX.Element {
  return (
    <AddBankContainer
      onConnected={() => {
        navigation.navigate('BankConnections');
      }}
      onSetUpTotp={() => {
        navigation.navigate('TotpEnrollment', { returnTo: 'AddBankConnection' });
      }}
    />
  );
}

const AddBankContainer = observer(function AddBankContainer({
  onConnected,
  onSetUpTotp,
}: {
  readonly onConnected: () => void;
  readonly onSetUpTotp: () => void;
}): React.JSX.Element {
  useEffect(() => {
    bankConnectionsStore.dismissOutcome();
    void bankConnectionsStore.loadCatalogue();
  }, []);

  async function pick(bank: Bank): Promise<void> {
    await bankConnectionsStore.connect(bank);
    if (bankConnectionsStore.outcome === 'ok') {
      onConnected();
    }
  }

  async function retry(): Promise<void> {
    await bankConnectionsStore.retryConsent();
    if (bankConnectionsStore.outcome === 'ok') {
      onConnected();
    }
  }

  return (
    <AddBankView
      status={bankConnectionsStore.catalogueStatus}
      banks={bankConnectionsStore.catalogue}
      connecting={bankConnectionsStore.connecting}
      completing={bankConnectionsStore.completing}
      outcome={bankConnectionsStore.outcome}
      outcomeBankName={bankConnectionsStore.outcomeBankName}
      onPick={(bank) => {
        void pick(bank);
      }}
      onRetry={() => {
        void bankConnectionsStore.loadCatalogue();
      }}
      onRetryConsent={
        bankConnectionsStore.lastBank === null
          ? undefined
          : () => {
              void retry();
            }
      }
      onSetUpTotp={onSetUpTotp}
      onDismissOutcome={() => {
        bankConnectionsStore.dismissOutcome();
      }}
    />
  );
});
