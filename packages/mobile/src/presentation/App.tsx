import { DEFAULT_LOCALE } from '../domain/locale.js';
import React, { useMemo } from 'react';
import { NavigationContainer, getStateFromPath } from '@react-navigation/native';
import type { LinkingOptions } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { getLocales } from 'expo-localization';
import { rememberInviteFromPath } from '../application/household/pendingInvite.js';
import { RootNavigator } from './navigation/RootNavigator.js';
import { LocaleProvider } from './LocaleProvider.js';
import { ServerLocaleSync } from './ServerLocaleSync.js';
import type { RootStackParamList } from './navigation/types.js';
import { apiClient, tokenStore } from '../infrastructure/index.js';
import { useIsAuthenticated } from './navigation/useIsAuthenticated.js';
import { AuthGate } from './AuthGate.js';
import { BiometricGate } from './components/BiometricGate.js';
import {
  FontGate,
  ThemeProvider,
  toNavigationTheme,
  toStatusBarStyle,
  useGlass,
} from './theme/index.js';

function loadStoredTokens(): Promise<void> {
  return tokenStore.load();
}

/**
 * Deep linking configuration.
 *
 * Supported URLs:
 *   Universal:  https://app.power-budget.com/auth/magic-link?token=<token>
 *   Universal:  https://app.power-budget.com/auth/oauth/google/callback?code=<code>&state=<state>
 *   Universal:  https://app.power-budget.com/invite/accept?token=<token>
 *   Custom scheme: powerbudget://auth/magic-link?token=<token>
 *   Custom scheme: powerbudget://auth/oauth/google/callback?code=<code>&state=<state>
 */
const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['https://app.power-budget.com', 'powerbudget://'],
  // A signed-out visitor has no App route to land on, so the invite token is kept for after login.
  getStateFromPath(path, options) {
    rememberInviteFromPath(path);

    return getStateFromPath(path, options);
  },
  config: {
    screens: {
      Auth: {
        screens: {
          MagicLink: 'auth/magic-link',
          OAuthCallback: 'auth/oauth/google/callback',
        },
      },
      App: {
        screens: {
          Household: 'invite/accept',
          Tabs: {
            screens: {
              Dashboard: 'dashboard',
              Plans: 'plans',
            },
          },
        },
      },
    },
  },
};

function currentSessionId(): number {
  return apiClient.sessionId;
}

function getDeviceLanguage(): string {
  return getLocales()[0]?.languageCode ?? DEFAULT_LOCALE;
}

function ThemedNavigation(): React.JSX.Element {
  const glass = useGlass();
  const navigationTheme = useMemo(() => toNavigationTheme(glass), [glass]);

  return (
    <NavigationContainer linking={linking} theme={navigationTheme}>
      <RootNavigator />
      <StatusBar style={toStatusBarStyle(glass)} />
    </NavigationContainer>
  );
}

export function App(): React.JSX.Element {
  const authenticated = useIsAuthenticated(tokenStore);

  return (
    <ThemeProvider>
      <FontGate>
        <LocaleProvider
          deviceLanguage={getDeviceLanguage()}
          sessionKey={authenticated}
          getSessionId={currentSessionId}
        >
          <ServerLocaleSync authenticated={authenticated} />
          <AuthGate loadTokens={loadStoredTokens}>
            <BiometricGate>
              <ThemedNavigation />
            </BiometricGate>
          </AuthGate>
        </LocaleProvider>
      </FontGate>
    </ThemeProvider>
  );
}
