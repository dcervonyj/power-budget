import type { OverBudgetThresholdsError } from '@power-budget/core';
import type { UserProfileDto } from '@power-budget/shared-app/contract';
import type { ThemePreference } from '../../../theme/index.js';

export type SettingsLocale = UserProfileDto['locale'];

export type SettingsCurrency = NonNullable<UserProfileDto['baseCurrency']>;

export type SettingsLoadState = 'loading' | 'ready' | 'error';

export type SettingsSaveState = 'idle' | 'saving' | 'saved' | 'error';

export const SETTINGS_LOCALES: readonly SettingsLocale[] = ['en', 'pl', 'uk', 'ru'];

/** Language names shown in their own language, so they never need translating. */
export const LOCALE_NAMES: Record<SettingsLocale, string> = {
  en: 'English',
  pl: 'Polski',
  uk: 'Українська',
  ru: 'Русский',
};

export const SETTINGS_CURRENCIES: readonly SettingsCurrency[] = [
  'PLN',
  'EUR',
  'USD',
  'GBP',
  'UAH',
  'RUB',
  'CHF',
  'CZK',
  'SEK',
  'NOK',
  'DKK',
];

/** The loaded profile; present only while the profile has loaded. */
export interface SettingsProfile {
  readonly email: string;
  readonly locale: SettingsLocale;
}

export interface SettingsSecurityProps {
  readonly loadState: SettingsLoadState;
  /** Whether two-factor authentication is on; meaningful when `loadState` is `ready`. */
  readonly enabled: boolean;
  readonly onRetry: () => void;
  readonly onSetUp: () => void;
}

export interface SettingsViewProps {
  readonly loadState: SettingsLoadState;
  readonly profile: SettingsProfile | null;
  readonly nameDraft: string;
  readonly nameSave: SettingsSaveState;
  readonly preference: ThemePreference;
  readonly baseCurrency: SettingsCurrency | null;
  readonly preferencesError: boolean;
  readonly biometricAvailable: boolean;
  readonly biometricEnabled: boolean;
  readonly biometricError: boolean;
  readonly signingOut: boolean;
  readonly onRetry: () => void;
  readonly onNameChange: (name: string) => void;
  readonly onNameSave: () => void;
  readonly onPreferenceChange: (preference: ThemePreference) => void;
  readonly onLocaleChange: (locale: SettingsLocale) => void;
  readonly onCurrencyChange: (currency: SettingsCurrency) => void;
  readonly onBiometricChange: (enabled: boolean) => void;
  readonly onSignOut: () => void;
  /** Household email alert thresholds; the section is hidden when absent. */
  readonly thresholds?: OverBudgetThresholdsProps;
  /** The caller's own accounts and their "personal" mark; the section is hidden when absent. */
  readonly accounts?: PersonalAccountsProps;
  /** Two-factor authentication status and its set-up entry; hidden when absent. */
  readonly security?: SettingsSecurityProps;
}

export type OverBudgetThresholdsLoadState = 'loading' | 'ready' | 'not_owner' | 'failed';

export type OverBudgetThresholdsSaveError = OverBudgetThresholdsError | 'not_owner' | 'save_failed';

export interface OverBudgetThresholdsProps {
  readonly loadState: OverBudgetThresholdsLoadState;
  readonly input: string;
  readonly saving: boolean;
  readonly saved: boolean;
  readonly error: OverBudgetThresholdsSaveError | null;
  readonly onRetry: () => void;
  readonly onInputChange: (text: string) => void;
  readonly onSave: () => void;
}

export type PersonalAccountsLoadState = 'loading' | 'ready' | 'failed';

/** One of the caller's own accounts, as the Accounts section shows it (ACC-001). */
export interface PersonalAccountRow {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly isPersonal: boolean;
}

export interface PersonalAccountsProps {
  readonly loadState: PersonalAccountsLoadState;
  readonly accounts: readonly PersonalAccountRow[];
  readonly savingIds: readonly string[];
  readonly saveFailed: boolean;
  readonly onRetry: () => void;
  readonly onChange: (accountId: string, isPersonal: boolean) => void;
}
