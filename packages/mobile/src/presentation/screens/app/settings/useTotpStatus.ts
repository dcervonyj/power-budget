import { useCallback, useEffect, useRef, useState } from 'react';
import type { TotpStatusDto } from '@power-budget/shared-app/contract';
import { apiClient } from '../../../../infrastructure/index.js';
import type { SettingsSecurityProps } from './settingsTypes.js';

/** What the Settings screen needs from its navigation: focus events and the enrol route. */
export interface SecurityNavigation {
  addListener(event: 'focus', listener: () => void): () => void;
  navigate(screen: 'TotpEnrollment', params: { returnTo: 'Settings' }): void;
}

/**
 * Security section data: GET /auth/totp/status on mount and every time the screen regains focus,
 * so the status reads "on" when the user comes back from the enrolment.
 */
export function useTotpStatus(navigation: SecurityNavigation): SettingsSecurityProps {
  const [loadState, setLoadState] = useState<SettingsSecurityProps['loadState']>('loading');
  const [enabled, setEnabled] = useState(false);

  const latestRequest = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    latestRequest.current += 1;
    const request = latestRequest.current;
    try {
      const status = (await apiClient.get<TotpStatusDto>('/auth/totp/status')).data;
      if (request === latestRequest.current) {
        setEnabled(status.enabled);
        setLoadState('ready');
      }
    } catch {
      // A superseded request must not turn a newer answer into an error.
      if (request === latestRequest.current) {
        setLoadState('error');
      }
    }
  }, []);

  useEffect(() => {
    void load();

    return navigation.addListener('focus', () => {
      void load();
    });
  }, [load, navigation]);

  return {
    loadState,
    enabled,
    onRetry: () => {
      void load();
    },
    onSetUp: () => {
      navigation.navigate('TotpEnrollment', { returnTo: 'Settings' });
    },
  };
}
