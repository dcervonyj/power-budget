import { apiClient } from '../../../composition.js';
import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { readApiError } from '@power-budget/shared-app';
import { VerifyEmailView, type VerifyEmailStage } from './EmailVerificationViews.js';

/**
 * The verification link of the email lands here (AUTH-002). The registrant confirms with their
 * password (401 keeps the link valid); 410 means the link expired or was already used.
 */
export function VerifyEmailScreen(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [stage, setStage] = useState<VerifyEmailStage>(token === null ? 'expired' : 'password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [wrongPassword, setWrongPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [resent, setResent] = useState(false);
  const [tooManyAttempts, setTooManyAttempts] = useState(false);
  const [resendFailed, setResendFailed] = useState(false);

  async function verify(linkToken: string): Promise<void> {
    setIsLoading(true);
    setWrongPassword(false);
    try {
      await apiClient.post('/auth/verify-email', { token: linkToken, password });
      setStage('verified');
    } catch (err) {
      const status = readApiError(err).status;
      if (status === 401) {
        setWrongPassword(true);
      } else {
        setStage(status === 410 ? 'expired' : 'failed');
      }
    } finally {
      setIsLoading(false);
    }
  }

  async function resend(): Promise<void> {
    setIsLoading(true);
    setResent(false);
    setTooManyAttempts(false);
    setResendFailed(false);
    try {
      await apiClient.post('/auth/verify-email/resend', { email });
      setResent(true);
    } catch (err) {
      const tooMany = readApiError(err).status === 429;
      setTooManyAttempts(tooMany);
      setResendFailed(!tooMany);
    } finally {
      setIsLoading(false);
    }
  }

  const onVerifySubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (token !== null) {
      void verify(token);
    }
  };

  const onResendSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    void resend();
  };

  return (
    <VerifyEmailView
      stage={stage}
      email={email}
      password={password}
      wrongPassword={wrongPassword}
      loading={isLoading}
      resent={resent}
      tooManyAttempts={tooManyAttempts}
      resendFailed={resendFailed}
      onEmailChange={setEmail}
      onPasswordChange={setPassword}
      onVerifySubmit={onVerifySubmit}
      onResendSubmit={onResendSubmit}
    />
  );
}
