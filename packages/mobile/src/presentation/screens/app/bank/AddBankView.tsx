import React, { useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import type { Bank, LoadStatus } from '../../../../application/bank/BankConnectionsStore.js';
import { Input } from '../../../components/Input.js';
import { BODY_FONT, TOUCH_TARGET } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { SkeletonList } from '../../../glass/overlays/Skeleton.js';
import { makeStyles } from '../../../theme/index.js';
import { matchingBanks } from './matchingBanks.js';
import { useBankLabels } from './useBankLabels.js';
import { OutcomeNotice } from './OutcomeNotice.js';
import type { ConsentOutcome } from '../../../../application/bank/BankConnectionsStore.js';

export interface AddBankViewProps {
  readonly status: LoadStatus;
  readonly banks: readonly Bank[];
  readonly connecting: boolean;
  readonly outcome: ConsentOutcome | null;
  readonly onPick: (bank: Bank) => void;
  readonly onRetry: () => void;
  readonly onDismissOutcome: () => void;
}

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.md },
  row: { minHeight: TOUCH_TARGET, justifyContent: 'center', padding: glass.space.md },
  name: { color: glass.colors.fg, fontFamily: BODY_FONT, fontSize: glass.type.body.mobile },
  note: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
}));

/** The banks a user can connect, with a search; picking one starts the consent. */
export function AddBankView(props: AddBankViewProps): React.JSX.Element {
  const styles = useStyles();
  const labels = useBankLabels();
  const [search, setSearch] = useState('');
  // Choices belong to a successful current load: after a failed reload nothing stale is offered.
  const banks = props.status === 'ready' ? matchingBanks(props.banks, search) : [];

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      {props.outcome === null ? null : (
        <OutcomeNotice outcome={props.outcome} labels={labels} onDismiss={props.onDismissOutcome} />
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
        <Input label={labels.addSearch()} value={search} onChangeText={setSearch} />
      ) : null}
      {props.connecting ? <Text style={styles.note}>{labels.addConnecting()}</Text> : null}
      {props.status === 'ready' && banks.length === 0 ? (
        <Text style={styles.note}>{labels.addEmpty()}</Text>
      ) : null}
      {banks.map((bank) => (
        <GlassPanel key={`${bank.provider}:${bank.id}`}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.pick(bank.name)}
            disabled={props.connecting}
            onPress={() => {
              props.onPick(bank);
            }}
            style={styles.row}
          >
            <Text style={styles.name}>{bank.name}</Text>
          </Pressable>
        </GlassPanel>
      ))}
    </ScrollView>
  );
}
