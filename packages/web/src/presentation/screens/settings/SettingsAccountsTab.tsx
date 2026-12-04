import React, { useEffect } from 'react';
import { FormattedMessage } from 'react-intl';
import { observer } from 'mobx-react-lite';
import type { AccountDto } from '@power-budget/shared-app/contract';
import { personalAccountsStore } from '../../../composition.js';
import { Button } from '../../components/Button.js';
import { GlassPanel } from '../../glass/material/GlassPanel.js';
import '../../glass/controls/controls.css';
import { ACTIONS_STYLE, ERROR_STYLE, NOTE_STYLE, SECTION_STYLE } from './settingsStyles.js';

const ROW_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--pb-glass-space-sm)',
  minHeight: 44,
  color: 'var(--pb-glass-fg)',
};

/** Settings, Accounts: the owner marks an own account personal or shares it again (ACC-001). */
export const SettingsAccountsTab = observer(function SettingsAccountsTab(): React.JSX.Element {
  const store = personalAccountsStore;

  useEffect(() => {
    void store.load();
  }, [store]);

  if (store.loadState === 'failed') {
    return (
      <GlassPanel material="frosted" depth={1} contentStyle={SECTION_STYLE}>
        <p role="alert" style={ERROR_STYLE}>
          <FormattedMessage
            id="settings.accounts.loadError"
            defaultMessage="Could not load your accounts."
          />
        </p>
        <div style={ACTIONS_STYLE}>
          <Button
            variant="secondary"
            onClick={() => {
              void store.load();
            }}
          >
            <FormattedMessage id="common.retry" defaultMessage="Retry" />
          </Button>
        </div>
      </GlassPanel>
    );
  }

  function renderAccount(account: AccountDto): React.JSX.Element {
    return (
      <label key={account.id} style={ROW_STYLE}>
        <input
          type="checkbox"
          checked={account.isPersonal}
          disabled={store.savingIds.includes(account.id)}
          onChange={(event) => {
            void store.setPersonal(account.id, event.target.checked);
          }}
        />
        <FormattedMessage
          id="settings.accounts.personal"
          defaultMessage="{name} ({currency}) is personal"
          values={{ name: account.name, currency: account.currency }}
        />
      </label>
    );
  }

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={SECTION_STYLE}>
      <p style={NOTE_STYLE}>
        <FormattedMessage
          id="settings.accounts.description"
          defaultMessage="A personal account stays out of shared household totals, shared plans and household emails. Other household members never see its transactions or amounts. The change applies to all periods, past and future."
        />
      </p>
      {store.loadState === 'ready' && store.accounts.length === 0 ? (
        <p role="status" style={NOTE_STYLE}>
          <FormattedMessage
            id="settings.accounts.empty"
            defaultMessage="You have no accounts yet."
          />
        </p>
      ) : null}
      {store.accounts.map(renderAccount)}
      {store.failedId === null ? null : (
        <p role="alert" style={ERROR_STYLE}>
          <FormattedMessage
            id="settings.saveError"
            defaultMessage="Could not save. Please try again."
          />
        </p>
      )}
    </GlassPanel>
  );
});
