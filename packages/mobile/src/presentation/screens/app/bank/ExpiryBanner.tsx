import React from 'react';
import { Text, View } from 'react-native';
import { Button } from '../../../components/Button.js';
import { Icon } from '../../../glass/atoms/Icon.js';
import { BODY_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { makeStyles, useGlass } from '../../../theme/index.js';
import { useBankLabels } from './useBankLabels.js';

export interface ExpiryBannerProps {
  readonly name: string;
  readonly daysLeft: number;
  readonly disabled: boolean;
  readonly onReconnect: () => void;
}

const ICON_SIZE = 18;

const useStyles = makeStyles((glass) => ({
  card: { padding: glass.space.md, gap: glass.space.sm },
  message: { flexDirection: 'row', alignItems: 'center', gap: glass.space.xs },
  fixed: { flexShrink: 0 },
  text: {
    flex: 1,
    color: glass.colors.fg,
    fontFamily: BODY_FONT,
    fontSize: glass.type.body.mobile,
  },
}));

/** Bank access ends within the renewal window: says when and offers the reconnect. */
export function ExpiryBanner(props: ExpiryBannerProps): React.JSX.Element {
  const styles = useStyles();
  const glass = useGlass();
  const labels = useBankLabels();

  return (
    <GlassPanel>
      <View style={styles.card} testID="bank-expiry-banner">
        <View style={styles.message}>
          <View style={styles.fixed}>
            <Icon name="clock" size={ICON_SIZE} color={glass.colors.over} />
          </View>
          <Text style={styles.text}>{labels.bannerExpiring(props.name, props.daysLeft)}</Text>
        </View>
        <Button
          variant="primary"
          accessibilityLabel={labels.bannerActionLabel(props.name)}
          disabled={props.disabled}
          onPress={props.onReconnect}
        >
          {labels.bannerAction()}
        </Button>
      </View>
    </GlassPanel>
  );
}
