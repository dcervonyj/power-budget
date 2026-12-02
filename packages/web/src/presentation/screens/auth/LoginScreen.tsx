import { apiClient, tokenStore } from '../../../composition.js';
import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { readApiError } from '@power-budget/shared-app';
import type { AuthTokensDto, GoogleLoginDto, LoginDto } from '@power-budget/shared-app/contract';
import { returnPath } from '../../guards/returnPath.js';
import { LoginView, type LoginError } from './LoginView.js';

type LoginOutcome = 'requiresTotp' | LoginError;

/** Error bodies carry a stable `code` (CLN-002/CLN-004): 403 requires_totp, 401 totp_invalid, 429 ... */
function classifyLoginError(err: unknown): LoginOutcome {
  switch (readApiError(err).code) {
    case 'requires_totp':
      return 'requiresTotp';
    case 'totp_invalid':
      return 'invalidTotp';
    case 'invalid_credentials':
      return 'invalidCredentials';
    case 'email_not_verified':
      return 'emailNotVerified';
    case 'google_account_link_unverified':
      return 'googleLinkUnverified';
    case 'google_challenge_expired':
      return 'googleChallengeExpired';
    case 'too_many_requests':
      return 'tooManyAttempts';
    default:
      return 'serverError';
  }
}

export function LoginScreen(): React.JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [showTotp, setShowTotp] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginError, setLoginError] = useState<LoginError | null>(null);
  // The Google token waits here while the server asks for the authenticator code.
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [verificationResent, setVerificationResent] = useState(false);
  const [googleRefreshKey, setGoogleRefreshKey] = useState(0);

  const finishLogin = async (tokens: AuthTokensDto): Promise<void> => {
    await tokenStore.setTokens(tokens.accessToken, tokens.refreshToken);
    // Back to where RequireAuth came from, e.g. the invite link /invite/accept?token=.
    void navigate(returnPath(location.state));
  };

  const signInWithGoogle = async (idToken: string, code?: string): Promise<void> => {
    setIsLoading(true);
    setLoginError(null);
    try {
      const body: GoogleLoginDto = code ? { idToken, totp: code } : { idToken };
      const res = await apiClient.post<AuthTokensDto>('/auth/google', body);
      await finishLogin(res.data);
    } catch (err) {
      const outcome = classifyLoginError(err);
      if (outcome === 'requiresTotp') {
        setGoogleToken(idToken);
        setShowTotp(true);
      } else if (outcome === 'googleChallengeExpired') {
        // The nonce is gone: drop the token and the code step, renew the button's challenge.
        setGoogleToken(null);
        setShowTotp(false);
        setTotp('');
        setGoogleRefreshKey((current) => current + 1);
        setLoginError(outcome);
      } else {
        // A mistyped or throttled code is retryable with the same token (the server spends the
        // nonce only after the second factor passed); anything else needs a fresh Google token.
        if (outcome !== 'invalidTotp' && outcome !== 'tooManyAttempts') {
          setGoogleToken(null);
        }
        setLoginError(outcome);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const onGoogleCredential = (idToken: string): Promise<void> => signInWithGoogle(idToken);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (googleToken !== null) {
      await signInWithGoogle(googleToken, totp);

      return;
    }
    setIsLoading(true);
    setLoginError(null);
    try {
      const body: LoginDto = showTotp && totp ? { email, password, totp } : { email, password };
      const res = await apiClient.post<AuthTokensDto>('/auth/login', body);
      await finishLogin(res.data);
    } catch (err) {
      const outcome = classifyLoginError(err);
      if (outcome === 'requiresTotp') {
        setShowTotp(true);
      } else {
        setLoginError(outcome);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const resendVerification = async (): Promise<void> => {
    try {
      await apiClient.post('/auth/verify-email/resend', { email });
      setVerificationResent(true);
    } catch {
      setLoginError('serverError');
    }
  };

  const onSubmit = (e: React.FormEvent): void => {
    setVerificationResent(false);
    void handleSubmit(e);
  };

  return (
    <LoginView
      email={email}
      password={password}
      totp={totp}
      showTotp={showTotp}
      loading={isLoading}
      error={loginError}
      linkState={location.state}
      googleRefreshKey={googleRefreshKey}
      onEmailChange={setEmail}
      onPasswordChange={setPassword}
      onTotpChange={setTotp}
      onSubmit={onSubmit}
      onGoogleCredential={onGoogleCredential}
      onResendVerification={() => void resendVerification()}
      verificationResent={verificationResent}
    />
  );
}
