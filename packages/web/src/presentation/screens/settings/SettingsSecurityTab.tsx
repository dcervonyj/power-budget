import { settingsStore } from '../../../composition.js';
import React, { useEffect } from 'react';
import { FormattedMessage } from 'react-intl';
import { observer } from 'mobx-react-lite';
import { useNavigate } from 'react-router-dom';
import { ROUTE_PATHS } from '../../../infrastructure/navigation/routePaths.js';
import { Button } from '../../components/Button.js';
import { ErrorBanner } from '../../components/shared/ErrorBanner.js';
import { GlassPanel } from '../../glass/material/GlassPanel.js';
import { totpEnrollUrl } from '../auth/totpReturn.js';
import { HEADING_STYLE, NOTE_STYLE, SECTION_STYLE } from './settingsStyles.js';

/** Settings > Security: whether two-factor authentication is on, and the way to set it up. */
export const SettingsSecurityTab = observer(function SettingsSecurityTab(): React.JSX.Element {
  const navigate = useNavigate();

  useEffect(() => {
    void settingsStore.loadTotpStatus();
  }, []);

  return (
    <SecurityView
      enabled={settingsStore.totpEnabled}
      loadFailed={settingsStore.totpStatusFailed}
      onSetUp={() => {
        void navigate(totpEnrollUrl(ROUTE_PATHS.settingsSecurity));
      }}
      onRetry={() => {
        void settingsStore.loadTotpStatus();
      }}
    />
  );
});

export interface SecurityViewProps {
  /** Null until the status is known. */
  readonly enabled: boolean | null;
  readonly loadFailed: boolean;
  readonly onSetUp: () => void;
  readonly onRetry: () => void;
}

export function SecurityView({
  enabled,
  loadFailed,
  onSetUp,
  onRetry,
}: SecurityViewProps): React.JSX.Element {
  return (
    <GlassPanel material="frosted" depth={1} contentStyle={SECTION_STYLE}>
      <h2 style={HEADING_STYLE}>
        <FormattedMessage id="settings.security.title" defaultMessage="Two-factor authentication" />
      </h2>
      {loadFailed && (
        <ErrorBanner
          message={
            <FormattedMessage
              id="settings.security.loadFailed"
              defaultMessage="Could not load the two-factor authentication status."
            />
          }
          onRetry={onRetry}
        />
      )}
      {enabled !== null && (
        <p style={NOTE_STYLE} role="status">
          {enabled ? (
            <FormattedMessage id="settings.security.status.on" defaultMessage="Status: on" />
          ) : (
            <FormattedMessage id="settings.security.status.off" defaultMessage="Status: off" />
          )}
        </p>
      )}
      {enabled === false && (
        <div>
          <Button variant="primary" onClick={onSetUp}>
            <FormattedMessage
              id="settings.security.setUp"
              defaultMessage="Set up two-factor authentication"
            />
          </Button>
        </div>
      )}
    </GlassPanel>
  );
}
