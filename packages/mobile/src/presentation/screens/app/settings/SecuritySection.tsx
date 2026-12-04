import React from 'react';
import { Text } from 'react-native';
import { useIntl } from 'react-intl';
import { LABEL_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { Skeleton } from '../../../glass/overlays/Skeleton.js';
import { Button } from '../../../components/Button.js';
import { makeStyles } from '../../../theme/index.js';
import type { SettingsSecurityProps } from './settingsTypes.js';

const useStyles = makeStyles((glass) => ({
  section: { padding: glass.space.lg, gap: glass.space.md },
  heading: {
    color: glass.colors.fg,
    fontFamily: LABEL_FONT,
    fontSize: glass.type.heading.mobile,
  },
  status: { color: glass.colors.dim, fontFamily: LABEL_FONT, fontSize: glass.type.small.mobile },
}));

/** Two-factor authentication: its status (on or off) and, while off, the button to set it up. */
export function SecuritySection({
  loadState,
  enabled,
  onRetry,
  onSetUp,
}: SettingsSecurityProps): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();

  return (
    <GlassPanel material="frosted" depth={1} contentStyle={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {intl.formatMessage({
          id: 'settings.security.title',
          defaultMessage: 'Two-factor authentication',
        })}
      </Text>
      {loadState === 'loading' ? <Skeleton height={24} /> : null}
      {loadState === 'error' ? (
        <ErrorBanner
          message={intl.formatMessage({
            id: 'settings.security.loadFailed',
            defaultMessage: 'Could not load the two-factor authentication status.',
          })}
          onRetry={onRetry}
        />
      ) : null}
      {loadState === 'ready' ? (
        <Text style={styles.status}>
          {enabled
            ? intl.formatMessage({
                id: 'settings.security.status.on',
                defaultMessage: 'Status: on',
              })
            : intl.formatMessage({
                id: 'settings.security.status.off',
                defaultMessage: 'Status: off',
              })}
        </Text>
      ) : null}
      {loadState === 'ready' && !enabled ? (
        <Button variant="primary" onPress={onSetUp}>
          {intl.formatMessage({
            id: 'settings.security.setUp',
            defaultMessage: 'Set up two-factor authentication',
          })}
        </Button>
      ) : null}
    </GlassPanel>
  );
}
