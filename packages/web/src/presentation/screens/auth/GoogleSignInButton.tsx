import React, { useEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import type { GoogleNonceDto, GoogleSigninConfigDto } from '@power-budget/shared-app/contract';
import { apiClient } from '../../../composition.js';
import { loadGoogleIdentity } from '../../../infrastructure/security/googleIdentity.js';

export interface GoogleSignInButtonProps {
  /** Called with the Google ID token. The button gets a fresh nonce once it settles. */
  readonly onCredential: (idToken: string) => Promise<void>;
  /** Bumped by the parent when the API refused the token as expired: renew the challenge. */
  readonly refreshKey: number;
}

interface Challenge {
  readonly clientId: string;
  readonly nonce: string;
}

const BUTTON_WIDTH = 320;
/** The API nonce lives 10 minutes; a challenge older than this is renewed before use. */
export const CHALLENGE_REFRESH_MS = 8 * 60 * 1000;

const SECTION_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 'var(--pb-glass-space-sm)',
  marginTop: 'var(--pb-glass-space-md)',
};

const DIVIDER_STYLE: React.CSSProperties = {
  fontSize: 'var(--pb-glass-type-body-web)',
  color: 'var(--pb-glass-dim)',
};

/**
 * "Continue with Google" (Google Identity Services). Shown only when the API reports Google
 * sign-in as configured (GET /auth/google/config), so an unconfigured deploy shows nothing.
 * The API issues the nonce Google signs into the ID token (replay protection).
 */
export function GoogleSignInButton({
  onCredential,
  refreshKey,
}: GoogleSignInButtonProps): React.JSX.Element | null {
  const intl = useIntl();
  const slot = useRef<HTMLDivElement>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [round, setRound] = useState(0);
  // True from the moment a renewal starts until the fresh nonce is initialised. The Google
  // button (an iframe that pointer and keyboard could still activate) is not mounted meanwhile.
  const [renewing, setRenewing] = useState(false);
  const issuedAt = useRef(Date.now());
  const latest = useRef(onCredential);

  useEffect(() => {
    latest.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let active = true;
    setRenewing(true);
    void fetchChallenge().then((next) => {
      if (active) {
        issuedAt.current = Date.now();
        setChallenge(next);
        setRenewing(false);
      }
    });
    // A page left open must not offer an expired nonce: renew it before the API drops it.
    const timer = window.setTimeout(() => {
      setRound((current) => current + 1);
    }, CHALLENGE_REFRESH_MS);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [round]);

  useEffect(() => {
    if (refreshKey > 0) {
      setRenewing(true);
      setRound((current) => current + 1);
    }
  }, [refreshKey]);

  // Timers do not run while a tab is suspended: compare the clock whenever the user comes
  // back or points at the button, and renew at once when the nonce is too old.
  useEffect(() => {
    const renewIfStale = (): void => {
      if (Date.now() - issuedAt.current >= CHALLENGE_REFRESH_MS) {
        setRenewing(true);
        setRound((current) => current + 1);
      }
    };
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        renewIfStale();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', renewIfStale);
    window.addEventListener('pageshow', renewIfStale);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', renewIfStale);
      window.removeEventListener('pageshow', renewIfStale);
    };
  }, []);

  useEffect(() => {
    const parent = slot.current;
    if (renewing || challenge === null || parent === null) {
      return undefined;
    }
    let active = true;
    const handle = (response: { readonly credential?: string }): void => {
      if (response.credential === undefined) {
        return;
      }
      void latest.current(response.credential).finally(() => {
        setRound((current) => current + 1);
      });
    };
    void loadGoogleIdentity()
      .then((google) => {
        if (!active) {
          return;
        }
        google.initialize({
          client_id: challenge.clientId,
          nonce: challenge.nonce,
          callback: handle,
          auto_select: false,
        });
        parent.replaceChildren();
        google.renderButton(parent, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          locale: intl.locale,
          width: BUTTON_WIDTH,
        });
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [challenge, renewing, intl.locale]);

  if (challenge === null) {
    return null;
  }

  return (
    <div style={SECTION_STYLE} data-testid="google-signin">
      <span style={DIVIDER_STYLE}>
        <FormattedMessage id="screen.login.google.divider" defaultMessage="or" />
      </span>
      {!renewing && <div ref={slot} />}
    </div>
  );
}

/** Null when Google sign-in is off, or when the config or nonce cannot be fetched. */
async function fetchChallenge(): Promise<Challenge | null> {
  try {
    const config = await apiClient.get<GoogleSigninConfigDto>('/auth/google/config');
    if (!config.data.enabled || config.data.clientId === null) {
      return null;
    }
    const nonce = await apiClient.post<GoogleNonceDto>('/auth/google/nonce', {});

    return { clientId: config.data.clientId, nonce: nonce.data.nonce };
  } catch {
    return null;
  }
}
