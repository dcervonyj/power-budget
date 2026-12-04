import React, { useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import type { Bank, LoadStatus } from '../../../../application/bank/BankConnectionsStore.js';
import { Input } from '../../../components/Input.js';
import { Icon } from '../../../glass/atoms/Icon.js';
import { LABEL_FONT, BODY_FONT, TOUCH_TARGET } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { SkeletonList } from '../../../glass/overlays/Skeleton.js';
import { makeStyles, useGlass } from '../../../theme/index.js';
import { matchingBanks } from './matchingBanks.js';
import { useBankLabels } from './useBankLabels.js';
import { BankConsentIntro } from './BankConsentIntro.js';
import { OutcomeNotice } from './OutcomeNotice.js';
import type { ConsentOutcome } from '../../../../application/bank/BankConnectionsStore.js';

export interface AddBankViewProps {
  readonly status: LoadStatus;
  readonly banks: readonly Bank[];
  readonly connecting: boolean;
  readonly completing: boolean;
  readonly outcome: ConsentOutcome | null;
  readonly outcomeBankName: string;
  /** Search text to start with (the gallery shows a search without a match). */
  readonly initialSearch?: string;
  /** Bank whose consent intro to show first (the gallery shows the intro step). */
  readonly initialPicked?: Bank;
  readonly onPick: (bank: Bank) => void;
  readonly onRetry: () => void;
  readonly onDismissOutcome: () => void;
  /** Retry of a failed consent; absent when its bank is not known. */
  readonly onRetryConsent?: () => void;
  /** Opens the 2FA enrolment (the outcome `requires_totp_enrollment`). */
  readonly onSetUpTotp?: () => void;
}

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.md },
  header: { gap: glass.space.md },
  separator: { height: glass.space.md },
  row: {
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: glass.space.sm,
    padding: glass.space.md,
  },
  rowBusy: { opacity: 0.5 },
  name: {
    flex: 1,
    color: glass.colors.fg,
    fontFamily: LABEL_FONT,
    fontSize: glass.type.body.mobile,
  },
  fixed: { flexShrink: 0 },
  chevron: { flexShrink: 0, transform: [{ rotate: '-90deg' }] },
  note: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
}));

/** The banks a user can connect, with a search; picking one starts the consent. */
export function AddBankView(props: AddBankViewProps): React.JSX.Element {
  const styles = useStyles();
  const glass = useGlass();
  const labels = useBankLabels();
  const [search, setSearch] = useState(props.initialSearch ?? '');
  const [picked, setPicked] = useState<Bank | null>(props.initialPicked ?? null);
  // Choices belong to a successful current load: after a failed reload nothing stale is offered.
  const banks = props.status === 'ready' ? matchingBanks(props.banks, search) : [];
  const header = (
    <View style={styles.header}>
      {props.outcome === null ? null : (
        <OutcomeNotice
          outcome={props.outcome}
          bankName={props.outcomeBankName}
          labels={labels}
          onDismiss={props.onDismissOutcome}
          onRetry={props.onRetryConsent}
          onSetUpTotp={props.onSetUpTotp}
        />
      )}
      {props.status === 'error' ? (
        <ErrorBanner message={labels.addLoadError()} onRetry={props.onRetry} />
      ) : null}
      {props.status === 'loading' || props.status === 'idle' ? (
        <>
          <Text style={styles.note}>{labels.addLoading()}</Text>
          <SkeletonList />
        </>
      ) : null}
      {props.status === 'ready' ? (
        <Input
          label={labels.addSearch()}
          placeholder={labels.addSearch()}
          value={search}
          onChangeText={setSearch}
        />
      ) : null}
      {props.connecting ? (
        <Text style={styles.note}>
          {props.completing ? labels.addCompleting() : labels.addConnecting()}
        </Text>
      ) : null}
      {props.status === 'ready' && banks.length === 0 ? (
        <Text style={styles.note}>{labels.addEmpty()}</Text>
      ) : null}
    </View>
  );

  if (picked !== null) {
    return (
      <BankConsentIntro
        bank={picked}
        onContinue={() => {
          setPicked(null);
          props.onPick(picked);
        }}
        onCancel={() => {
          setPicked(null);
        }}
      />
    );
  }

  return (
    <FlatList
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      data={banks}
      keyExtractor={keyOf}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <GlassPanel>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.pick(item.name)}
            accessibilityState={{ disabled: props.connecting }}
            disabled={props.connecting}
            onPress={() => {
              setPicked(item);
            }}
            style={[styles.row, props.connecting && styles.rowBusy]}
          >
            <View style={styles.fixed}>
              <Icon name="bank" size={ROW_ICON_SIZE} color={glass.colors.dim} />
            </View>
            <Text style={styles.name}>{item.name}</Text>
            <View style={styles.chevron}>
              <Icon name="chevron-down" size={ROW_ICON_SIZE} color={glass.colors.dim} />
            </View>
          </Pressable>
        </GlassPanel>
      )}
      ItemSeparatorComponent={Gap}
    />
  );
}

const ROW_ICON_SIZE = 20;

function keyOf(bank: Bank): string {
  return `${bank.provider}:${bank.id}`;
}

function Gap(): React.JSX.Element {
  const styles = useStyles();

  return <View style={styles.separator} />;
}
