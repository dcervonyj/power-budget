import { useIntl } from 'react-intl';
import en from '../../../../../assets/locales/en/household.json';
import type {
  HouseholdInviteError,
  HouseholdInviteNotice,
  JoinError,
} from '../../../../application/household/HouseholdStore.js';

type MessageId = keyof typeof en;

const INVITE_ERRORS: Record<HouseholdInviteError, MessageId> = {
  household_full: 'household.invite.error.full',
  invite_self: 'household.invite.error.self',
  too_many_requests: 'household.invite.error.tooMany',
  invalid_email: 'household.invite.error.email',
  failed: 'household.invite.error.failed',
};

const NOTICES: Record<HouseholdInviteNotice, MessageId> = {
  sent: 'household.invite.notice.sent',
  resent: 'household.invite.notice.resent',
  revoked: 'household.invite.notice.revoked',
};

const JOIN_ERRORS: Record<JoinError, MessageId> = {
  missing_token: 'household.join.error.missingToken',
  email_mismatch: 'household.join.error.emailMismatch',
  invite_not_found: 'household.join.error.notFound',
  invite_expired: 'household.join.error.expired',
  invite_already_used: 'household.join.error.used',
  already_in_household: 'household.join.error.alreadyInHousehold',
  household_full: 'household.join.error.full',
  household_not_empty: 'household.join.error.notEmpty',
  failed: 'household.join.error.failed',
};

export interface HouseholdLabels {
  text(id: MessageId, values?: Record<string, string>): string;
  inviteError(error: HouseholdInviteError): string;
  notice(notice: HouseholdInviteNotice): string;
  joinError(error: JoinError): string;
  date(iso: string): string;
}

/** i18n strings of the household screen (household.* messages, en defaults from the en file). */
export function useHouseholdLabels(): HouseholdLabels {
  const intl = useIntl();
  const text = (id: MessageId, values?: Record<string, string>): string =>
    intl.formatMessage({ id, defaultMessage: en[id] }, values);

  return {
    text,
    inviteError: (error) => text(INVITE_ERRORS[error]),
    notice: (notice) => text(NOTICES[notice]),
    joinError: (error) => text(JOIN_ERRORS[error]),
    // A calendar date in UTC, like the bank expiry and the web invite row.
    date: (iso) => intl.formatDate(iso, { dateStyle: 'medium', timeZone: 'UTC' }),
  };
}
