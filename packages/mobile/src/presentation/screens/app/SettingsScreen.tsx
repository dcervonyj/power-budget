import React from 'react';
import { SettingsView } from './settings/SettingsView.js';
import { usePersonalAccounts } from './settings/usePersonalAccounts.js';
import { useOverBudgetThresholds } from './settings/useOverBudgetThresholds.js';
import { useSettings } from './settings/useSettings.js';

/** Settings tab: the data container around SettingsView. */
export function SettingsScreen(): React.JSX.Element {
  const settings = useSettings();
  const thresholds = useOverBudgetThresholds();
  const accounts = usePersonalAccounts();

  return <SettingsView {...settings} thresholds={thresholds} accounts={accounts} />;
}
