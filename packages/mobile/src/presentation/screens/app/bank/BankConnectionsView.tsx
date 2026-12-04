import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { consentStateOf } from '@power-budget/shared-app';
import type { ConsentState } from '@power-budget/shared-app';
import type {
  BankConnectionRow,
  ConsentOutcome,
  LoadStatus,
} from '../../../../application/bank/BankConnectionsStore.js';
import { Icon } from '../../../glass/atoms/Icon.js';
import type { IconName } from '../../../glass/atoms/iconPaths.js';
import { StatusTag } from '../../../glass/atoms/StatusTag.js';
import { BODY_FONT, LABEL_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { EmptyState } from '../../../glass/overlays/EmptyState.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { SkeletonList } from '../../../glass/overlays/Skeleton.js';
import { Button } from '../../../components/Button.js';
import { makeStyles, useGlass } from '../../../theme/index.js';
import { ExpiryBanner } from './ExpiryBanner.js';
import { OutcomeNotice } from './OutcomeNotice.js';
import { useBankLabels } from './useBankLabels.js';

export interface BankConnectionsViewProps {
  readonly status: LoadStatus;
  readonly connections: readonly BankConnectionRow[];
  readonly now: Date;
  readonly outcome: ConsentOutcome | null;
  readonly outcomeBankName: string;
  readonly refreshingIds: readonly string[];
  readonly refreshFailedId: string | null;
  readonly onRetryRefresh: () => void;
  readonly connecting: boolean;
  readonly completing: boolean;
  readonly onReconnect: (row: BankConnectionRow) => void;
  readonly onRefresh: (id: string) => void;
  readonly onAdd: () => void;
  readonly onRetry: () => void;
  readonly onDismissOutcome: () => void;
  /** Retry of a failed consent; absent when its bank is not known. */
  readonly onRetryConsent?: () => void;
  /** Opens the 2FA enrolment (the outcome `requires_totp_enrollment`). */
  readonly onSetUpTotp?: () => void;
}

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.md },
  card: { padding: glass.space.md, gap: glass.space.xs },
  fixed: { flexShrink: 0 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: glass.space.xs },
  name: { color: glass.colors.fg, fontFamily: LABEL_FONT, fontSize: glass.type.heading.mobile },
  status: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
  note: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
}));

/** The bank connections of the household: name, status, expiry; an Add action. */
export function BankConnectionsView(props: BankConnectionsViewProps): React.JSX.Element {
  const styles = useStyles();
  const labels = useBankLabels();
  const failedRow = props.connections.find((row) => row.id === props.refreshFailedId);
  const empty = props.connections.length === 0;
  const expiring = firstExpiring(props.connections, props.now);

  return (
    <ScrollView contentContainerStyle={styles.page} testID="bank-connections">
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
      {failedRow === undefined ? null : (
        <ErrorBanner message={labels.refreshError(failedRow.name)} onRetry={props.onRetryRefresh} />
      )}
      {props.status === 'error' ? (
        <ErrorBanner message={labels.loadError()} onRetry={props.onRetry} />
      ) : null}
      {empty && (props.status === 'loading' || props.status === 'idle') ? <SkeletonList /> : null}
      {empty && props.status === 'ready' ? (
        <EmptyState
          title={labels.emptyTitle()}
          subtitle={labels.emptySubtitle()}
          action={{ label: labels.emptyAction(), onPress: props.onAdd }}
        />
      ) : null}
      {empty ? null : (
        <>
          {props.connecting ? (
            <Text style={styles.status}>
              {props.completing ? labels.addCompleting() : labels.addConnecting()}
            </Text>
          ) : null}
          {expiring === null ? null : (
            <ExpiryBanner
              name={expiring.row.name}
              daysLeft={expiring.daysLeft}
              disabled={props.connecting}
              onReconnect={() => {
                props.onReconnect(expiring.row);
              }}
            />
          )}
          {props.connections.map((row) => (
            <ConnectionCard
              key={row.id}
              row={row}
              now={props.now}
              refreshing={props.refreshingIds.includes(row.id)}
              busy={props.connecting}
              onReconnect={props.onReconnect}
              onRefresh={props.onRefresh}
            />
          ))}
          <Button variant="primary" disabled={props.connecting} onPress={props.onAdd}>
            {labels.add()}
          </Button>
        </>
      )}
    </ScrollView>
  );
}

interface ConnectionCardProps {
  readonly row: BankConnectionRow;
  readonly now: Date;
  readonly refreshing: boolean;
  readonly busy: boolean;
  readonly onReconnect: (row: BankConnectionRow) => void;
  readonly onRefresh: (id: string) => void;
}

function ConnectionCard(props: ConnectionCardProps): React.JSX.Element {
  const { row } = props;
  const styles = useStyles();
  const glass = useGlass();
  const labels = useBankLabels();
  const state = consentStateOf(row, props.now);
  const consent = labels.consent(state, row.expiresAt);
  const needsReconnect = state.kind !== 'active' && state.kind !== 'disconnected';

  return (
    <GlassPanel>
      <View style={styles.card}>
        <View style={styles.identity}>
          <View style={styles.fixed}>
            <Icon name="bank" size={BANK_ICON_SIZE} color={glass.colors.dim} />
          </View>
          <Text accessibilityRole="header" style={styles.name}>
            {row.name}
          </Text>
        </View>
        <StatusTag
          kind={tagKindOf(state)}
          icon={tagIconOf(state)}
          label={labels.status(state.kind)}
        />
        {consent === null ? null : <Text style={styles.note}>{consent}</Text>}
        {needsReconnect ? (
          <Button
            variant="primary"
            accessibilityLabel={labels.reconnectLabel(row.name)}
            disabled={props.busy}
            onPress={() => {
              props.onReconnect(row);
            }}
          >
            {labels.reconnect()}
          </Button>
        ) : null}
        {state.kind === 'disconnected' ? null : (
          <Button
            variant="secondary"
            accessibilityLabel={labels.refreshLabel(row.name)}
            loading={props.refreshing}
            disabled={props.busy}
            onPress={() => {
              props.onRefresh(row.id);
            }}
          >
            {labels.refresh()}
          </Button>
        )}
      </View>
    </GlassPanel>
  );
}

const BANK_ICON_SIZE = 24;

interface ExpiringRow {
  readonly row: BankConnectionRow;
  readonly daysLeft: number;
}

/** The first connection whose access ends within the renewal window; expired ones keep their card. */
function firstExpiring(rows: readonly BankConnectionRow[], now: Date): ExpiringRow | null {
  for (const row of rows) {
    const state = consentStateOf(row, now);
    if (state.kind === 'expiring') {
      return { row, daysLeft: state.daysLeft };
    }
  }

  return null;
}

function tagKindOf(state: ConsentState): 'ok' | 'over' | 'neutral' {
  switch (state.kind) {
    case 'active':
      return 'ok';
    case 'disconnected':
      return 'neutral';
    case 'expiring':
    case 'expired':
    case 'reconnect':
      return 'over';
  }
}

function tagIconOf(state: ConsentState): IconName {
  switch (state.kind) {
    case 'active':
      return 'check';
    case 'expiring':
      return 'clock';
    case 'expired':
      return 'link-off';
    case 'reconnect':
      return 'warning';
    case 'disconnected':
      return 'lock';
  }
}
