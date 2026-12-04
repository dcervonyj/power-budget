import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type {
  HouseholdInviteResponseDto,
  HouseholdMemberResponseDto,
} from '@power-budget/shared-app/contract';
import type {
  HouseholdInviteError,
  HouseholdInviteNotice,
  HouseholdLoadStatus,
  JoinError,
} from '../../../../application/household/HouseholdStore.js';
import { StatusTag } from '../../../glass/atoms/StatusTag.js';
import { BODY_FONT, LABEL_FONT } from '../../../glass/controls/fonts.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { EmptyState } from '../../../glass/overlays/EmptyState.js';
import { ErrorBanner } from '../../../glass/overlays/ErrorBanner.js';
import { SkeletonList } from '../../../glass/overlays/Skeleton.js';
import { Button } from '../../../components/Button.js';
import { Input } from '../../../components/Input.js';
import { makeStyles } from '../../../theme/index.js';
import { useHouseholdLabels } from './useHouseholdLabels.js';
import type { HouseholdLabels } from './useHouseholdLabels.js';

export interface HouseholdViewProps {
  readonly status: HouseholdLoadStatus;
  readonly members: readonly HouseholdMemberResponseDto[];
  readonly invites: readonly HouseholdInviteResponseDto[];
  readonly userId: string;
  readonly isOwner: boolean;
  readonly canInvite: boolean;
  readonly full: boolean;
  readonly inviteBusy: boolean;
  readonly inviteError: HouseholdInviteError | null;
  readonly inviteNotice: HouseholdInviteNotice | null;
  readonly joinBusy: boolean;
  readonly joinError: JoinError | null;
  readonly joined: boolean;
  /** An invite link or code that arrived with a deep link. */
  readonly initialInvite: string;
  readonly onRetry: () => void;
  readonly onInvite: (email: string) => void;
  readonly onResend: (inviteId: string) => void;
  readonly onRevoke: (inviteId: string) => void;
  readonly onJoin: (linkOrToken: string) => void;
}

const useStyles = makeStyles((glass) => ({
  page: { padding: glass.space.lg, gap: glass.space.md },
  card: { padding: glass.space.md, gap: glass.space.sm },
  title: { color: glass.colors.fg, fontFamily: LABEL_FONT, fontSize: glass.type.heading.mobile },
  name: { color: glass.colors.fg, fontFamily: LABEL_FONT, fontSize: glass.type.label.mobile },
  caption: { color: glass.colors.dim, fontFamily: BODY_FONT, fontSize: glass.type.small.mobile },
  row: { gap: glass.space.xs },
}));

/** Members, the owner's invite form and open invite, and accepting a partner's invite. */
export function HouseholdView(props: HouseholdViewProps): React.JSX.Element {
  const styles = useStyles();
  const labels = useHouseholdLabels();
  const loading = props.status === 'idle' || props.status === 'loading';

  return (
    <ScrollView contentContainerStyle={styles.page} testID="household">
      {props.status === 'error' ? (
        <ErrorBanner message={labels.text('household.loadFailed')} onRetry={props.onRetry} />
      ) : null}
      {loading ? <SkeletonList /> : null}
      {props.status === 'none' ? (
        <>
          <EmptyState title={labels.text('household.none')} />
          <JoinCard {...props} labels={labels} />
        </>
      ) : null}
      {props.status === 'ready' ? <Ready {...props} labels={labels} /> : null}
    </ScrollView>
  );
}

function Ready(
  props: HouseholdViewProps & { readonly labels: HouseholdLabels },
): React.JSX.Element {
  const styles = useStyles();
  const { labels } = props;

  return (
    <>
      <GlassPanel>
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.title}>
            {labels.text('household.members.title')}
          </Text>
          {props.members.map((member) => (
            <MemberRow
              key={member.userId}
              member={member}
              isYou={member.userId === props.userId}
              labels={labels}
            />
          ))}
          {props.isOwner
            ? props.invites.map((invite) => (
                <InviteRow
                  key={invite.id}
                  invite={invite}
                  busy={props.inviteBusy}
                  labels={labels}
                  onResend={props.onResend}
                  onRevoke={props.onRevoke}
                />
              ))
            : null}
          {props.canInvite ? (
            <InviteForm
              hasOpenInvite={props.invites.length > 0}
              busy={props.inviteBusy}
              labels={labels}
              onInvite={props.onInvite}
            />
          ) : null}
          {props.full ? (
            <Text style={styles.caption}>{labels.text('household.invite.full')}</Text>
          ) : null}
          {!props.isOwner && !props.full ? (
            <Text style={styles.caption}>{labels.text('household.invite.ownerOnly')}</Text>
          ) : null}
          {props.inviteError === null ? null : (
            <ErrorBanner message={labels.inviteError(props.inviteError)} />
          )}
          {props.inviteNotice === null ? null : (
            <StatusTag kind="ok" label={labels.notice(props.inviteNotice)} />
          )}
        </View>
      </GlassPanel>
      {props.canInvite || props.joined ? <JoinCard {...props} /> : null}
    </>
  );
}

function MemberRow(props: {
  readonly member: HouseholdMemberResponseDto;
  readonly isYou: boolean;
  readonly labels: HouseholdLabels;
}): React.JSX.Element {
  const styles = useStyles();
  const { member, labels } = props;
  const name = member.displayName === '' ? member.email : member.displayName;
  const label = props.isYou ? [name, labels.text('household.members.you')].join(' ') : name;

  return (
    <View style={styles.row}>
      <Text style={styles.name}>{label}</Text>
      {member.displayName === '' ? null : <Text style={styles.caption}>{member.email}</Text>}
      <StatusTag
        kind="neutral"
        icon="users"
        label={labels.text(
          member.role === 'owner' ? 'household.members.owner' : 'household.members.member',
        )}
      />
    </View>
  );
}

function InviteRow(props: {
  readonly invite: HouseholdInviteResponseDto;
  readonly busy: boolean;
  readonly labels: HouseholdLabels;
  readonly onResend: (inviteId: string) => void;
  readonly onRevoke: (inviteId: string) => void;
}): React.JSX.Element {
  const styles = useStyles();
  const { invite, labels } = props;
  const expired = invite.status === 'expired';
  const date = labels.date(invite.expiresAt);

  return (
    <View style={styles.row}>
      <Text style={styles.name}>{invite.email}</Text>
      <StatusTag
        kind={expired ? 'over' : 'neutral'}
        icon={expired ? 'warning' : 'clock'}
        label={labels.text(expired ? 'household.invite.expired' : 'household.invite.pending', {
          date,
        })}
      />
      <Button
        variant="secondary"
        disabled={props.busy}
        accessibilityLabel={labels.text('household.invite.resendLabel', { email: invite.email })}
        onPress={() => {
          props.onResend(invite.id);
        }}
      >
        {labels.text('household.invite.resend')}
      </Button>
      <Button
        variant="danger"
        disabled={props.busy}
        accessibilityLabel={labels.text('household.invite.revokeLabel', { email: invite.email })}
        onPress={() => {
          props.onRevoke(invite.id);
        }}
      >
        {labels.text('household.invite.revoke')}
      </Button>
    </View>
  );
}

function InviteForm(props: {
  readonly hasOpenInvite: boolean;
  readonly busy: boolean;
  readonly labels: HouseholdLabels;
  readonly onInvite: (email: string) => void;
}): React.JSX.Element {
  const styles = useStyles();
  const { labels } = props;
  const [email, setEmail] = useState('');

  return (
    <View style={styles.row}>
      <Input
        label={labels.text('household.invite.emailLabel')}
        placeholder={labels.text('household.invite.emailPlaceholder')}
        keyboardType="email-address"
        autoCapitalize="none"
        value={email}
        onChangeText={setEmail}
      />
      <Button
        variant="primary"
        loading={props.busy}
        onPress={() => {
          props.onInvite(email);
        }}
      >
        {labels.text(props.hasOpenInvite ? 'household.invite.replace' : 'household.invite.send')}
      </Button>
      <Text style={styles.caption}>{labels.text('household.invite.limit')}</Text>
    </View>
  );
}

function JoinCard(
  props: HouseholdViewProps & { readonly labels: HouseholdLabels },
): React.JSX.Element {
  const styles = useStyles();
  const { labels } = props;
  const { initialInvite } = props;
  const [value, setValue] = useState(initialInvite);
  useEffect(() => {
    // A new invite link opened while this screen is mounted replaces the field.
    if (initialInvite !== '') {
      setValue(initialInvite);
    }
  }, [initialInvite]);

  return (
    <GlassPanel>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>
          {labels.text('household.join.title')}
        </Text>
        <Text style={styles.caption}>{labels.text('household.join.explainer')}</Text>
        <Input
          label={labels.text('household.join.fieldLabel')}
          placeholder={labels.text('household.join.fieldPlaceholder')}
          autoCapitalize="none"
          value={value}
          onChangeText={setValue}
        />
        <Button
          variant="primary"
          loading={props.joinBusy}
          onPress={() => {
            props.onJoin(value);
          }}
        >
          {labels.text('household.join.accept')}
        </Button>
        {props.joinError === null ? null : (
          <ErrorBanner message={labels.joinError(props.joinError)} />
        )}
        {props.joined ? <StatusTag kind="ok" label={labels.text('household.join.done')} /> : null}
      </View>
    </GlassPanel>
  );
}
