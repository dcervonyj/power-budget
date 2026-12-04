import React from 'react';
import { Text, View } from 'react-native';
import type { Bank } from '../../../../application/bank/BankConnectionsStore.js';
import { Button } from '../../../components/Button.js';
import { Icon } from '../../../glass/atoms/Icon.js';
import { BODY_FONT, LABEL_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { makeStyles, useGlass } from '../../../theme/index.js';
import { useBankLabels } from './useBankLabels.js';

export interface BankConsentIntroProps {
  readonly bank: Bank;
  readonly onContinue: () => void;
  readonly onCancel: () => void;
}

const ICON_SIZE = 18;

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.md },
  card: { padding: glass.space.md, gap: glass.space.sm },
  bank: { color: glass.colors.fg, fontFamily: LABEL_FONT, fontSize: glass.type.heading.mobile },
  title: { color: glass.colors.dim, fontFamily: LABEL_FONT, fontSize: glass.type.small.mobile },
  scope: { flexDirection: 'row', alignItems: 'center', gap: glass.space.xs },
  fixed: { flexShrink: 0 },
  scopeText: {
    flex: 1,
    color: glass.colors.fg,
    fontFamily: BODY_FONT,
    fontSize: glass.type.body.mobile,
  },
  note: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
}));

/** What we read from the bank and where the user goes next; the bank opens only on Continue. */
export function BankConsentIntro(props: BankConsentIntroProps): React.JSX.Element {
  const styles = useStyles();
  const glass = useGlass();
  const labels = useBankLabels();
  const scopes = [labels.introAccounts(), labels.introTransactions(), labels.introHistory()];

  return (
    <View style={styles.page} testID="bank-consent-intro">
      <GlassPanel>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.bank}>
            {props.bank.name}
          </Text>
          <Text style={styles.title}>{labels.introTitle()}</Text>
          {scopes.map((scope) => (
            <View key={scope} style={styles.scope}>
              <View style={styles.fixed}>
                <Icon name="check" size={ICON_SIZE} color={glass.colors.ok} />
              </View>
              <Text style={styles.scopeText}>{scope}</Text>
            </View>
          ))}
          <Text style={styles.note}>{labels.introRedirect()}</Text>
        </View>
      </GlassPanel>
      <Button
        variant="primary"
        accessibilityLabel={labels.introContinueLabel(props.bank.name)}
        onPress={props.onContinue}
      >
        {labels.introContinue()}
      </Button>
      <Button
        variant="secondary"
        accessibilityLabel={labels.introCancelLabel(props.bank.name)}
        onPress={props.onCancel}
      >
        {labels.introCancel()}
      </Button>
    </View>
  );
}
