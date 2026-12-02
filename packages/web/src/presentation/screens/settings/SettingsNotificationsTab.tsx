import React, { useEffect } from 'react';
import { defineMessages, FormattedMessage, useIntl } from 'react-intl';
import { observer } from 'mobx-react-lite';
import { overBudgetThresholdsStore } from '../../../composition.js';
import type { OverBudgetThresholdsSaveError } from '../../../application/settings/OverBudgetThresholdsStore.js';
import { Button } from '../../components/Button.js';
import { Input } from '../../components/Input.js';
import { GlassPanel } from '../../glass/material/GlassPanel.js';
import '../../glass/controls/controls.css';
import {
  ACTIONS_STYLE,
  ERROR_STYLE,
  NOTE_STYLE,
  SECTION_STYLE,
  SUCCESS_STYLE,
} from './settingsStyles.js';

const ERROR_MESSAGES = defineMessages<OverBudgetThresholdsSaveError>({
  empty: {
    id: 'settings.notifications.error.empty',
    defaultMessage: 'Enter at least one percentage.',
  },
  too_many: {
    id: 'settings.notifications.error.tooMany',
    defaultMessage: 'Enter at most 3 percentages.',
  },
  not_integer: {
    id: 'settings.notifications.error.notInteger',
    defaultMessage: 'Use whole numbers only, for example 80, 100.',
  },
  out_of_range: {
    id: 'settings.notifications.error.outOfRange',
    defaultMessage: 'Each percentage must be between 1 and 200.',
  },
  duplicate: {
    id: 'settings.notifications.error.duplicate',
    defaultMessage: 'Each percentage can appear only once.',
  },
  not_owner: {
    id: 'settings.notifications.error.notOwner',
    defaultMessage: 'Only the household owner can change this.',
  },
  save_failed: {
    id: 'settings.saveError',
    defaultMessage: 'Could not save. Please try again.',
  },
});

export const SettingsNotificationsTab = observer(
  function SettingsNotificationsTab(): React.JSX.Element {
    const intl = useIntl();
    const store = overBudgetThresholdsStore;

    useEffect(() => {
      void store.load();
    }, [store]);

    if (store.loadState === 'not_owner') {
      return (
        <GlassPanel material="frosted" depth={1} contentStyle={SECTION_STYLE}>
          <p role="status" style={NOTE_STYLE}>
            <FormattedMessage {...ERROR_MESSAGES.not_owner} />
          </p>
        </GlassPanel>
      );
    }
    if (store.loadState === 'failed') {
      return (
        <GlassPanel material="frosted" depth={1} contentStyle={SECTION_STYLE}>
          <p role="alert" style={ERROR_STYLE}>
            <FormattedMessage
              id="settings.notifications.loadError"
              defaultMessage="Could not load the email alert settings."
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

    return (
      <GlassPanel material="frosted" depth={1} contentStyle={SECTION_STYLE}>
        <p style={NOTE_STYLE}>
          <FormattedMessage
            id="settings.notifications.description"
            defaultMessage="We email you when a category reaches these percentages of its plan. Each percentage sends one email per category per plan period."
          />
        </p>
        <div style={{ maxWidth: 300 }}>
          <Input
            id="settings-over-budget-thresholds"
            label={intl.formatMessage({
              id: 'settings.notifications.thresholds',
              defaultMessage: 'Alert at (% of plan, up to 3, 1 to 200)',
            })}
            value={store.input}
            onChange={(value) => {
              store.setInput(value);
            }}
          />
        </div>
        <div style={ACTIONS_STYLE}>
          <Button
            variant="primary"
            loading={store.isSaving}
            disabled={store.loadState !== 'ready'}
            onClick={() => {
              void store.save();
            }}
          >
            <FormattedMessage id="settings.currency.save" defaultMessage="Save" />
          </Button>
          {store.justSaved && (
            <span role="status" style={SUCCESS_STYLE}>
              <FormattedMessage id="common.saved" defaultMessage="Saved!" />
            </span>
          )}
          {store.saveError !== null && (
            <span role="alert" style={ERROR_STYLE}>
              <FormattedMessage {...ERROR_MESSAGES[store.saveError]} />
            </span>
          )}
        </div>
      </GlassPanel>
    );
  },
);
