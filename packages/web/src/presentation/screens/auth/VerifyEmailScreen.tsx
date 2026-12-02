import { apiClient } from '../../../composition.js';
import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { readApiError } from '@power-budget/shared-app';
import { VerifyEmailView, type VerifyEmailStage } from './EmailVerificationViews.js';

/** The verification link of the email lands here (AUTH-002): 410 means expired or already used. */
export function VerifyEmailScreen(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [stage, setStage] = useState<VerifyEmailStage>(token === null ? 'expired' : 'verifying');
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [resent, setResent] = useState(false);
  const [tooManyAttempts, setTooManyAttempts] = useState(false);
  const verifiedOnMount = useRef(false);

  useEffect(() => {
    if (token === null || verifiedOnMount.current) {
      return;
    }
    verifiedOnMount.current = true;
    void verify(token);
  }, [token]);

  async function verify(linkToken: string): Promise<void> {
    try {
      await apiClient.post('/auth/verify-email', { token: linkToken });
      setStage('verified');
    } catch (err) {
      setStage(readApiError(err).status === 410 ? 'expired' : 'failed');
    }
  }

  async function resend(): Promise<void> {
    setIsLoading(true);
    setResent(false);
    setTooManyAttempts(false);
    try {
      await apiClient.post('/auth/verify-email/resend', { email });
      setResent(true);
    } catch (err) {
      setTooManyAttempts(readApiError(err).status === 429);
    } finally {
      setIsLoading(false);
    }
  }

  const onResendSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    void resend();
  };

  return (
    <VerifyEmailView
      stage={stage}
      email={email}
      loading={isLoading}
      resent={resent}
      tooManyAttempts={tooManyAttempts}
      onEmailChange={setEmail}
      onResendSubmit={onResendSubmit}
    />
  );
}
