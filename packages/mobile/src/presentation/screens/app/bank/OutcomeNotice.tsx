import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ConsentOutcome } from '../../../../application/bank/BankConnectionsStore.js';
import { Icon } from '../../../glass/atoms/Icon.js';
import { BODY_FONT, TOUCH_TARGET } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { Button } from '../../../components/Button.js';
import { makeStyles, useGlass } from '../../../theme/index.js';
import type { BankLabels } from './useBankLabels.js';

export interface OutcomeNoticeProps {
  readonly outcome: ConsentOutcome;
  readonly bankName: string;
  readonly labels: BankLabels;
  readonly onDismiss: () => void;
  /** Restarts the consent; given only when the bank of the failed consent is known. */
  readonly onRetry?: () => void;
  /** Opens the 2FA enrolment; shown with the `requires_totp_enrollment` outcome. */
  readonly onSetUpTotp?: () => void;
}

const ICON_SIZE = 18;

const useStyles = makeStyles((glass) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: glass.space.xs },
  grow: { flex: 1 },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: glass.space.xs,
    paddingLeft: glass.space.md,
  },
  text: {
    flex: 1,
    color: glass.colors.fg,
    fontFamily: BODY_FONT,
    fontSize: glass.type.body.mobile,
  },
  fixed: { flexShrink: 0 },
  close: {
    flexShrink: 0,
    width: TOUCH_TARGET,
    height: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));

/**
 * How the last consent ended. Failure is the error banner (icon, the word "Error", announced);
 * success and a closed browser are a quiet row. Each has a close button.
 */
export function OutcomeNotice({
  outcome,
  bankName,
  labels,
  onDismiss,
  onRetry,
  onSetUpTotp,
}: OutcomeNoticeProps): React.JSX.Element {
  const styles = useStyles();
  const glass = useGlass();
  const message = labels.outcome(outcome, bankName);
  const close = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={labels.dismiss()}
      onPress={onDismiss}
      style={styles.close}
    >
      <Icon name="close" size={ICON_SIZE} color={glass.colors.dim} />
    </Pressable>
  );
  if (outcome === 'requires_totp_enrollment') {
    return (
      <View style={styles.row}>
        <View style={styles.grow}>
          <ErrorBanner message={message} />
          <Button variant="primary" onPress={onSetUpTotp}>
            {labels.totpAction()}
          </Button>
        </View>
        {close}
      </View>
    );
  }
  if (outcome === 'error') {
    return (
      <View style={styles.row}>
        <View style={styles.grow}>
          <ErrorBanner message={message} onRetry={onRetry} />
        </View>
        {close}
      </View>
    );
  }

  return (
    <GlassPanel>
      <View style={styles.row}>
        <View style={styles.body}>
          {outcome === 'ok' ? (
            <View style={styles.fixed}>
              <Icon name="check" size={ICON_SIZE} color={glass.colors.ok} />
            </View>
          ) : null}
          <Text style={styles.text}>{message}</Text>
        </View>
        {close}
      </View>
    </GlassPanel>
  );
}
