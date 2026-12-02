import React from 'react';
import { Text, View } from 'react-native';
import type { ConsentOutcome } from '../../../../application/bank/BankConnectionsStore.js';
import { Button } from '../../../components/Button.js';
import { BODY_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { makeStyles } from '../../../theme/index.js';
import type { BankLabels } from './useBankLabels.js';

export interface OutcomeNoticeProps {
  readonly outcome: ConsentOutcome;
  readonly labels: BankLabels;
  readonly onDismiss: () => void;
}

const useStyles = makeStyles((glass) => ({
  body: { gap: glass.space.sm, padding: glass.space.md },
  text: { color: glass.colors.fg, fontFamily: BODY_FONT, fontSize: glass.type.body.mobile },
  error: { color: glass.colors.over },
}));

/** How the last consent ended: connected, failed or closed before the end. */
export function OutcomeNotice({
  outcome,
  labels,
  onDismiss,
}: OutcomeNoticeProps): React.JSX.Element {
  const styles = useStyles();

  return (
    <GlassPanel>
      <View style={styles.body} accessibilityRole="alert">
        <Text style={[styles.text, outcome === 'error' && styles.error]}>
          {labels.outcome(outcome)}
        </Text>
        <Button variant="secondary" onPress={onDismiss}>
          {labels.dismiss()}
        </Button>
      </View>
    </GlassPanel>
  );
}
