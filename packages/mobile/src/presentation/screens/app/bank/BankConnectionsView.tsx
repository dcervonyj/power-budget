import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import type {
  BankConnectionRow,
  ConsentOutcome,
  LoadStatus,
} from '../../../../application/bank/BankConnectionsStore.js';
import { StatusTag } from '../../../glass/atoms/StatusTag.js';
import { BODY_FONT, LABEL_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { EmptyState } from '../../../glass/overlays/EmptyState.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { SkeletonList } from '../../../glass/overlays/Skeleton.js';
import { Button } from '../../../components/Button.js';
import { makeStyles } from '../../../theme/index.js';
import { OutcomeNotice } from './OutcomeNotice.js';
import { useBankLabels } from './useBankLabels.js';

export interface BankConnectionsViewProps {
  readonly status: LoadStatus;
  readonly connections: readonly BankConnectionRow[];
  readonly outcome: ConsentOutcome | null;
  readonly refreshingIds: readonly string[];
  readonly refreshFailed: boolean;
  readonly onRetryRefresh: () => void;
  readonly connecting: boolean;
  readonly onReconnect: (row: BankConnectionRow) => void;
  readonly onRefresh: (id: string) => void;
  readonly onAdd: () => void;
  readonly onRetry: () => void;
  readonly onDismissOutcome: () => void;
}

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.md },
  card: { padding: glass.space.md, gap: glass.space.xs },
  name: { color: glass.colors.fg, fontFamily: LABEL_FONT, fontSize: glass.type.heading.mobile },
  note: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
}));

/** The bank connections of the household: name, status, expiry; an Add action. */
export function BankConnectionsView(props: BankConnectionsViewProps): React.JSX.Element {
  const styles = useStyles();
  const labels = useBankLabels();

  return (
    <ScrollView contentContainerStyle={styles.page} testID="bank-connections">
      {props.outcome === null ? null : (
        <OutcomeNotice outcome={props.outcome} labels={labels} onDismiss={props.onDismissOutcome} />
      )}
      {props.refreshFailed ? (
        <ErrorBanner message={labels.refreshError()} onRetry={props.onRetryRefresh} />
      ) : null}
      {props.status === 'error' ? (
        <ErrorBanner message={labels.loadError()} onRetry={props.onRetry} />
      ) : null}
      {props.status === 'loading' || props.status === 'idle' ? <SkeletonList /> : null}
      {props.status === 'ready' && props.connections.length === 0 ? (
        <EmptyState
          title={labels.emptyTitle()}
          subtitle={labels.emptySubtitle()}
          action={{ label: labels.add(), onPress: props.onAdd }}
        />
      ) : null}
      {props.status === 'ready' && props.connections.length > 0 ? (
        <>
          {props.connections.map((row) => (
            <ConnectionCard
              key={row.id}
              row={row}
              refreshing={props.refreshingIds.includes(row.id)}
              busy={props.connecting}
              onReconnect={props.onReconnect}
              onRefresh={props.onRefresh}
            />
          ))}
          <Button variant="primary" onPress={props.onAdd}>
            {labels.add()}
          </Button>
        </>
      ) : null}
    </ScrollView>
  );
}

interface ConnectionCardProps {
  readonly row: BankConnectionRow;
  readonly refreshing: boolean;
  readonly busy: boolean;
  readonly onReconnect: (row: BankConnectionRow) => void;
  readonly onRefresh: (id: string) => void;
}

function ConnectionCard(props: ConnectionCardProps): React.JSX.Element {
  const { row } = props;
  const styles = useStyles();
  const labels = useBankLabels();

  return (
    <GlassPanel>
      <View style={styles.card}>
        <Text style={styles.name}>{row.name}</Text>
        <StatusTag
          kind={row.status === 'active' ? 'ok' : 'over'}
          label={labels.status(row.status)}
        />
        {row.expiresAt === null ? null : (
          <Text style={styles.note}>{labels.expires(row.expiresAt)}</Text>
        )}
        {row.status === 'active' ? (
          <Button
            variant="secondary"
            disabled={props.refreshing}
            onPress={() => {
              props.onRefresh(row.id);
            }}
          >
            {props.refreshing ? labels.refreshing() : labels.refresh()}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={props.busy}
            onPress={() => {
              props.onReconnect(row);
            }}
          >
            {labels.reconnect()}
          </Button>
        )}
      </View>
    </GlassPanel>
  );
}
