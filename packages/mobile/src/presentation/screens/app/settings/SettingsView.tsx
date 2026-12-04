import { NO_SELECTION } from '../../../../domain/display.js';
import React from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { useIntl } from 'react-intl';
import type { IntlShape } from 'react-intl';
import { Avatar } from '../../../glass/atoms/Avatar.js';
import { FilterChips } from '../../../glass/controls/FilterChips.js';
import { SegmentedControl } from '../../../glass/controls/SegmentedControl.js';
import { Switch } from '../../../glass/controls/Switch.js';
import { BODY_FONT, LABEL_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { Skeleton } from '../../../glass/overlays/Skeleton.js';
import { Button } from '../../../components/Button.js';
import { Input } from '../../../components/Input.js';
import { SecuritySection } from './SecuritySection.js';
import { makeStyles } from '../../../theme/index.js';
import type { ThemePreference } from '../../../theme/index.js';
import { LOCALE_NAMES, SETTINGS_CURRENCIES, SETTINGS_LOCALES } from './settingsTypes.js';
import type {
  OverBudgetThresholdsProps,
  OverBudgetThresholdsSaveError,
  PersonalAccountRow,
  PersonalAccountsProps,
  SettingsProfile,
  SettingsViewProps,
} from './settingsTypes.js';

const PREFERENCES: readonly ThemePreference[] = ['system', 'dark', 'light'];

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.lg },
  section: { padding: glass.space.lg, gap: glass.space.md },
  heading: {
    color: glass.colors.fg,
    fontFamily: LABEL_FONT,
    fontSize: glass.type.heading.mobile,
  },
  note: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
  identity: { flexDirection: 'row', alignItems: 'center', gap: glass.space.md },
  email: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.body.mobile },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switchText: { flex: 1, gap: glass.space.xxs },
  status: { color: glass.colors.dim, fontFamily: LABEL_FONT, fontSize: glass.type.small.mobile },
  statusError: {
    color: glass.colors.over,
    fontFamily: LABEL_FONT,
    fontSize: glass.type.small.mobile,
  },
}));

/** Settings: profile, appearance, language, base currency, biometric unlock and sign out. */
/** Public web page of the privacy policy (the app has no in-app copy). */
export const PRIVACY_POLICY_URL = 'https://app.power-budget.com/privacy';

export function SettingsView(props: SettingsViewProps): React.JSX.Element {
  const styles = useStyles();
  const intl = useIntl();

  // Sign out stays available in every state, so a stalled profile request cannot trap the user.
  const signOut = (
    <Button variant="secondary" loading={props.signingOut} onPress={props.onSignOut}>
      {intl.formatMessage({ id: 'settings.signOut', defaultMessage: 'Sign out' })}
    </Button>
  );
  if (props.loadState === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.page} testID="settings-loading">
        <Skeleton height={180} />
        <Skeleton height={120} />
        {signOut}
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page} testID="settings-screen">
      {props.loadState === 'error' ? <SettingsLoadError onRetry={props.onRetry} /> : null}
      {props.profile === null ? null : <ProfileSection {...props} profile={props.profile} />}
      <AppearanceSection {...props} />
      {props.profile === null ? null : <PreferencesSection {...props} profile={props.profile} />}
      {props.thresholds === undefined ? null : <ThresholdsSection {...props.thresholds} />}
      {props.accounts === undefined ? null : <AccountsSection {...props.accounts} />}
      {props.security === undefined ? null : <SecuritySection {...props.security} />}
      {props.biometricAvailable ? <BiometricSection {...props} /> : null}
      <Button
        variant="secondary"
        onPress={() => {
          void Linking.openURL(PRIVACY_POLICY_URL);
        }}
      >
        {intl.formatMessage({ id: 'settings.privacyPolicy', defaultMessage: 'Privacy policy' })}
      </Button>
      {signOut}
    </ScrollView>
  );
}

function SettingsLoadError({ onRetry }: { readonly onRetry: () => void }): React.JSX.Element {
  const intl = useIntl();

  return (
    <ErrorBanner
      message={intl.formatMessage({
        id: 'settings.loadError',
        defaultMessage: 'Could not load your profile.',
      })}
      onRetry={onRetry}
    />
  );
}

function ProfileSection(
  props: SettingsViewProps & { readonly profile: SettingsProfile },
): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();
  const name = intl.formatMessage({ id: 'settings.profile.name', defaultMessage: 'Display name' });

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {intl.formatMessage({ id: 'settings.profile.title', defaultMessage: 'Profile' })}
      </Text>
      <View style={styles.identity}>
        <Avatar person={{ name: props.nameDraft }} size={56} />
        <Text style={styles.email}>{props.profile.email}</Text>
      </View>
      <Input label={name} value={props.nameDraft} onChangeText={props.onNameChange} />
      <Button
        variant="primary"
        loading={props.nameSave === 'saving'}
        disabled={props.nameDraft.trim() === ''}
        onPress={props.onNameSave}
      >
        {intl.formatMessage({ id: 'settings.profile.save', defaultMessage: 'Save changes' })}
      </Button>
      <SaveStatus state={props.nameSave} />
    </GlassPanel>
  );
}

function SaveStatus({
  state,
}: {
  readonly state: SettingsViewProps['nameSave'];
}): React.JSX.Element | null {
  const intl = useIntl();
  const styles = useStyles();

  if (state === 'saved') {
    return (
      <Text accessibilityRole="alert" style={styles.status}>
        {intl.formatMessage({ id: 'settings.saved', defaultMessage: 'Saved' })}
      </Text>
    );
  }
  if (state === 'error') {
    return (
      <Text accessibilityRole="alert" style={styles.statusError}>
        {intl.formatMessage({
          id: 'settings.saveError',
          defaultMessage: 'Could not save. Please try again.',
        })}
      </Text>
    );
  }

  return null;
}

function AppearanceSection({
  preference,
  onPreferenceChange,
}: SettingsViewProps): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();
  const labels: Record<ThemePreference, string> = {
    system: intl.formatMessage({ id: 'settings.appearance.system', defaultMessage: 'System' }),
    dark: intl.formatMessage({ id: 'settings.appearance.night', defaultMessage: 'Night' }),
    light: intl.formatMessage({ id: 'settings.appearance.day', defaultMessage: 'Day' }),
  };
  const title = intl.formatMessage({
    id: 'settings.appearance.title',
    defaultMessage: 'Appearance',
  });

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <Text style={styles.note}>
        {intl.formatMessage({
          id: 'settings.appearance.description',
          defaultMessage:
            'Choose Night, Day, or follow your device. The choice is kept on this device.',
        })}
      </Text>
      <SegmentedControl
        label={title}
        value={preference}
        onChange={onPreferenceChange}
        options={PREFERENCES.map((value) => ({ value, label: labels[value] }))}
      />
    </GlassPanel>
  );
}

function PreferencesSection(
  props: SettingsViewProps & { readonly profile: SettingsProfile },
): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();
  const language = intl.formatMessage({ id: 'settings.locale.title', defaultMessage: 'Language' });
  const currency = intl.formatMessage({
    id: 'settings.currency.title',
    defaultMessage: 'Base currency',
  });

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {language}
      </Text>
      <FilterChips
        label={language}
        value={props.profile.locale}
        onChange={props.onLocaleChange}
        options={SETTINGS_LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))}
      />
      <Text accessibilityRole="header" style={styles.heading}>
        {currency}
      </Text>
      <FilterChips
        label={currency}
        value={props.baseCurrency ?? NO_SELECTION}
        onChange={(value) => {
          const chosen = SETTINGS_CURRENCIES.find((code) => code === value);
          if (chosen !== undefined) {
            props.onCurrencyChange(chosen);
          }
        }}
        options={SETTINGS_CURRENCIES.map((value) => ({ value, label: value }))}
      />
      {props.preferencesError ? <SaveStatus state="error" /> : null}
    </GlassPanel>
  );
}

function BiometricSection({
  biometricEnabled,
  biometricError,
  onBiometricChange,
}: SettingsViewProps): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();
  const title = intl.formatMessage({
    id: 'settings.biometric.title',
    defaultMessage: 'Biometric unlock',
  });

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <View style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.heading}>{title}</Text>
          <Text style={styles.note}>
            {intl.formatMessage({
              id: 'settings.biometric.description',
              defaultMessage: 'Ask for Face ID, fingerprint or your passcode when the app opens.',
            })}
          </Text>
        </View>
        <Switch label={title} checked={biometricEnabled} onChange={onBiometricChange} />
      </View>
      {biometricError ? (
        <Text accessibilityRole="alert" style={styles.statusError}>
          {intl.formatMessage({
            id: 'settings.biometric.error',
            defaultMessage: 'Could not change biometric unlock. Please try again.',
          })}
        </Text>
      ) : null}
    </GlassPanel>
  );
}

function thresholdsErrorText(intl: IntlShape, error: OverBudgetThresholdsSaveError): string {
  switch (error) {
    case 'empty':
      return intl.formatMessage({
        id: 'settings.notifications.error.empty',
        defaultMessage: 'Enter at least one percentage.',
      });
    case 'too_many':
      return intl.formatMessage({
        id: 'settings.notifications.error.tooMany',
        defaultMessage: 'Enter at most 3 percentages.',
      });
    case 'not_integer':
      return intl.formatMessage({
        id: 'settings.notifications.error.notInteger',
        defaultMessage: 'Use whole numbers only, for example 80, 100.',
      });
    case 'out_of_range':
      return intl.formatMessage({
        id: 'settings.notifications.error.outOfRange',
        defaultMessage: 'Each percentage must be between 1 and 200.',
      });
    case 'duplicate':
      return intl.formatMessage({
        id: 'settings.notifications.error.duplicate',
        defaultMessage: 'Each percentage can appear only once.',
      });
    case 'not_owner':
      return intl.formatMessage({
        id: 'settings.notifications.error.notOwner',
        defaultMessage: 'Only the household owner can change this.',
      });
    case 'save_failed':
      return intl.formatMessage({
        id: 'settings.saveError',
        defaultMessage: 'Could not save. Please try again.',
      });
  }
}

function ThresholdsSection(props: OverBudgetThresholdsProps): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();
  const title = intl.formatMessage({
    id: 'settings.notifications.title',
    defaultMessage: 'Email alerts',
  });

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      {props.loadState === 'not_owner' ? (
        <Text accessibilityRole="alert" style={styles.note}>
          {thresholdsErrorText(intl, 'not_owner')}
        </Text>
      ) : null}
      {props.loadState === 'failed' ? (
        <ErrorBanner
          message={intl.formatMessage({
            id: 'settings.notifications.loadError',
            defaultMessage: 'Could not load the email alert settings.',
          })}
          onRetry={props.onRetry}
        />
      ) : null}
      {props.loadState === 'ready' ? (
        <>
          <Text style={styles.note}>
            {intl.formatMessage({
              id: 'settings.notifications.description',
              defaultMessage:
                'We email you when a category reaches these percentages of its plan. Each percentage sends one email per category per plan period.',
            })}
          </Text>
          <Input
            label={intl.formatMessage({
              id: 'settings.notifications.thresholds',
              defaultMessage: 'Alert at (% of plan, up to 3, 1 to 200)',
            })}
            value={props.input}
            onChangeText={props.onInputChange}
          />
          <Button variant="primary" loading={props.saving} onPress={props.onSave}>
            {intl.formatMessage({ id: 'settings.profile.save', defaultMessage: 'Save changes' })}
          </Button>
          {props.saved ? (
            <Text accessibilityRole="alert" style={styles.status}>
              {intl.formatMessage({ id: 'settings.saved', defaultMessage: 'Saved' })}
            </Text>
          ) : null}
          {props.error === null ? null : (
            <Text accessibilityRole="alert" style={styles.statusError}>
              {thresholdsErrorText(intl, props.error)}
            </Text>
          )}
        </>
      ) : null}
    </GlassPanel>
  );
}

function AccountsSection(props: PersonalAccountsProps): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();

  function renderAccount(account: PersonalAccountRow): React.JSX.Element {
    const label = intl.formatMessage(
      {
        id: 'settings.accounts.personal',
        defaultMessage: '{name} ({currency}) is personal',
      },
      { name: account.name, currency: account.currency },
    );

    return (
      <View key={account.id} style={styles.switchRow}>
        <View style={styles.switchText}>
          <Text style={styles.email}>{label}</Text>
        </View>
        <Switch
          label={label}
          checked={account.isPersonal}
          disabled={props.savingIds.includes(account.id)}
          onChange={(isPersonal) => {
            props.onChange(account.id, isPersonal);
          }}
        />
      </View>
    );
  }

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {intl.formatMessage({ id: 'settings.accounts.title', defaultMessage: 'Accounts' })}
      </Text>
      <Text style={styles.note}>
        {intl.formatMessage({
          id: 'settings.accounts.description',
          defaultMessage:
            'A personal account stays out of shared household totals, shared plans and household emails. Other household members never see its transactions or amounts. The change applies to all periods, past and future.',
        })}
      </Text>
      {props.loadState === 'failed' ? (
        <ErrorBanner
          message={intl.formatMessage({
            id: 'settings.accounts.loadError',
            defaultMessage: 'Could not load your accounts.',
          })}
          onRetry={props.onRetry}
        />
      ) : null}
      {props.loadState === 'ready' && props.accounts.length === 0 ? (
        <Text style={styles.note}>
          {intl.formatMessage({
            id: 'settings.accounts.empty',
            defaultMessage: 'You have no accounts yet.',
          })}
        </Text>
      ) : null}
      {props.accounts.map(renderAccount)}
      {props.saveFailed ? (
        <Text accessibilityRole="alert" style={styles.statusError}>
          {intl.formatMessage({
            id: 'settings.saveError',
            defaultMessage: 'Could not save. Please try again.',
          })}
        </Text>
      ) : null}
    </GlassPanel>
  );
}
