import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { clearPendingInvite } from '../../../application/household/pendingInvite.js';
import { householdStore } from '../../../infrastructure/index.js';
import type { AppStackScreenProps } from '../../navigation/types.js';
import { HouseholdView } from './household/HouseholdView.js';

/**
 * Household: members, the partner invite and accepting an invite. The invite link of the
 * email (`/invite/accept?token=`) opens this screen with the token filled in.
 */
export function HouseholdScreen({ route }: AppStackScreenProps<'Household'>): React.JSX.Element {
  return <HouseholdContainer initialInvite={route.params?.token ?? ''} />;
}

const HouseholdContainer = observer(function HouseholdContainer({
  initialInvite,
}: {
  readonly initialInvite: string;
}): React.JSX.Element {
  useEffect(() => {
    clearPendingInvite();
    void householdStore.load();
  }, []);
  const store = householdStore;

  return (
    <HouseholdView
      status={store.status}
      members={store.members}
      invites={store.invites}
      userId={store.userId}
      isOwner={store.isOwner}
      canInvite={store.canInvite}
      full={store.full}
      inviteBusy={store.inviteBusy}
      inviteError={store.inviteError}
      inviteNotice={store.inviteNotice}
      joinBusy={store.joinBusy}
      joinError={store.joinError}
      joined={store.joined}
      initialInvite={initialInvite}
      onRetry={() => {
        void store.load();
      }}
      onInvite={(email) => {
        void store.sendInvite(email);
      }}
      onResend={(id) => {
        void store.resendInvite(id);
      }}
      onRevoke={(id) => {
        void store.revokeInvite(id);
      }}
      onJoin={(linkOrToken) => {
        void store.join(linkOrToken);
      }}
    />
  );
});
