import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Bank } from '../../../application/bank/BankConnectionsStore.js';
import { bankConnectionsStore } from '../../../infrastructure/index.js';
import type { AppStackParamList } from '../../navigation/types.js';
import { AddBankView } from './bank/AddBankView.js';

type Props = NativeStackScreenProps<AppStackParamList, 'AddBankConnection'>;

/** Add a bank: the catalogue, then the consent in the system browser; back to the list when done. */
export const AddBankConnectionScreen = observer(function AddBankConnectionScreen({
  navigation,
}: Props): React.JSX.Element {
  useEffect(() => {
    bankConnectionsStore.dismissOutcome();
    void bankConnectionsStore.loadCatalogue();
  }, []);

  async function pick(bank: Bank): Promise<void> {
    await bankConnectionsStore.connect(bank);
    if (bankConnectionsStore.outcome === 'ok') {
      navigation.navigate('BankConnections');
    }
  }

  return (
    <AddBankView
      status={bankConnectionsStore.catalogueStatus}
      banks={bankConnectionsStore.catalogue}
      connecting={bankConnectionsStore.connecting}
      outcome={bankConnectionsStore.outcome}
      onPick={(bank) => {
        void pick(bank);
      }}
      onRetry={() => {
        void bankConnectionsStore.loadCatalogue();
      }}
      onDismissOutcome={() => {
        bankConnectionsStore.dismissOutcome();
      }}
    />
  );
});
