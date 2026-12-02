import { apiClient } from '../../../composition.js';
import React, { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { clearPendingConsent, pendingConsent } from '../../../application/bank/consentRedirect.js';
import { BankConsentCallbackView } from './BankConsentCallbackView.js';

const FAILED_PATH = '/bank-connections?error=consent_failed';

export function BankConsentCallbackScreen(): React.JSX.Element {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const didRun = useRef(false);

  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const errorParam = searchParams.get('error');
  const connectionId = pendingConsent();
  const invalid = errorParam !== null || !code || !state || connectionId === null;

  useEffect(() => {
    if (didRun.current) {
      return;
    }
    didRun.current = true;

    if (errorParam !== null || !code || !state || connectionId === null) {
      clearPendingConsent();
      void navigate(FAILED_PATH, { replace: true });

      return;
    }

    const completeConsent = async (): Promise<void> => {
      try {
        const query = new URLSearchParams({ code, state }).toString();
        await apiClient.get(`/bank-connections/${connectionId}/complete?${query}`);
        clearPendingConsent();
        void navigate('/bank-connections?connected=1', { replace: true });
      } catch {
        clearPendingConsent();
        void navigate(FAILED_PATH, { replace: true });
      }
    };
    void completeConsent();
  }, [errorParam, code, state, connectionId, navigate]);

  return <BankConsentCallbackView failed={invalid} />;
}
