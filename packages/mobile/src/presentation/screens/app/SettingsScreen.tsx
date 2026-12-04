import React from 'react';
import type { AppTabScreenProps } from '../../navigation/types.js';
import { SettingsView } from './settings/SettingsView.js';
import { usePersonalAccounts } from './settings/usePersonalAccounts.js';
import { useOverBudgetThresholds } from './settings/useOverBudgetThresholds.js';
import { useSettings } from './settings/useSettings.js';
import { useTotpStatus } from './settings/useTotpStatus.js';

/** Settings tab: the data container around SettingsView. */
export function SettingsScreen({ navigation }: AppTabScreenProps<'Settings'>): React.JSX.Element {
  const settings = useSettings();
  const thresholds = useOverBudgetThresholds();
  const accounts = usePersonalAccounts();
  const security = useTotpStatus(navigation);

  return (
    <SettingsView {...settings} thresholds={thresholds} accounts={accounts} security={security} />
  );
}
