import { bankConnectionStore } from '../../../composition.js';
import React, { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { useNavigate } from 'react-router-dom';
import {
  bankOf,
  matchingBanks,
  previousStep,
  type Bank,
  type Step,
} from '../../../application/bank/addBankFlow.js';
import { consentRedirectUri, goToConsent } from '../../../application/bank/consentRedirect.js';
import { ROUTE_PATHS } from '../../../infrastructure/navigation/routePaths.js';
import {
  AddBankConnectionView,
  type ConnectError,
} from '../../components/bank/AddBankConnectionView.js';
import { totpEnrollUrl } from '../auth/totpReturn.js';

export const AddBankConnectionScreen = observer(
  function AddBankConnectionScreen(): React.JSX.Element {
    const navigate = useNavigate();
    const [step, setStep] = useState<Step>('bank');
    const [bankSearch, setBankSearch] = useState('');
    const [selectedBank, setSelectedBank] = useState<Bank | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [connectError, setConnectError] = useState<ConnectError | null>(null);

    useEffect(() => {
      void bankConnectionStore.fetchCatalogue();
    }, []);

    async function connect(): Promise<void> {
      if (selectedBank === null) {
        return;
      }
      setSubmitting(true);
      setConnectError(null);
      const consentUrl = await bankConnectionStore.connect(
        selectedBank.provider,
        selectedBank.id,
        consentRedirectUri(),
      );
      setSubmitting(false);
      if (consentUrl === null) {
        setConnectError(
          bankConnectionStore.actionError === 'requires_totp_enrollment'
            ? 'requires_totp_enrollment'
            : 'failed',
        );

        return;
      }
      goToConsent(consentUrl);
    }

    function back(): void {
      if (step === 'bank') {
        void navigate(ROUTE_PATHS.bankConnections);

        return;
      }
      setConnectError(null);
      setStep(previousStep(step));
    }

    return (
      <AddBankConnectionView
        step={step}
        banks={matchingBanks(bankConnectionStore.catalogue.map(bankOf), bankSearch)}
        loading={bankConnectionStore.catalogueLoading}
        loadFailed={bankConnectionStore.catalogueFailed}
        bankSearch={bankSearch}
        selectedBank={selectedBank}
        submitting={submitting}
        connectError={connectError}
        onSetUpTotp={() => {
          void navigate(totpEnrollUrl(ROUTE_PATHS.addBankConnection));
        }}
        onSearch={setBankSearch}
        onBank={(bank) => {
          setSelectedBank(bank);
          setStep('scope');
        }}
        onBack={back}
        onNext={() => {
          setStep('connect');
        }}
        onConnect={() => {
          void connect();
        }}
      />
    );
  },
);
