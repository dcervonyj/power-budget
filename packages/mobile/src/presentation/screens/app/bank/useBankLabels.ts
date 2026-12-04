import { useIntl } from 'react-intl';
import type { ConsentState } from '@power-budget/shared-app';
import type { ConsentOutcome } from '../../../../application/bank/BankConnectionsStore.js';

export interface BankLabels {
  status(kind: ConsentState['kind']): string;
  outcome(outcome: ConsentOutcome, bankName: string): string;
  /** The consent line under the tag, or null when the state carries none. */
  consent(state: ConsentState, expiresAt: Date | null): string | null;
  reconnectLabel(name: string): string;
  refreshLabel(name: string): string;
  addCompleting(): string;
  emptyAction(): string;
  loadError(): string;
  add(): string;
  emptyTitle(): string;
  emptySubtitle(): string;
  addLoading(): string;
  addLoadError(): string;
  addEmpty(): string;
  addSearch(): string;
  addConnecting(): string;
  pick(name: string): string;
  dismiss(): string;
  totpAction(): string;
  reconnect(): string;
  refresh(): string;
  refreshing(): string;
  refreshError(name: string): string;
  introTitle(): string;
  introAccounts(): string;
  introTransactions(): string;
  introHistory(): string;
  introRedirect(): string;
  introContinue(): string;
  introContinueLabel(name: string): string;
  introCancel(): string;
  introCancelLabel(name: string): string;
  bannerExpiring(name: string, days: number): string;
  bannerAction(): string;
  bannerActionLabel(name: string): string;
}

/** i18n strings of the bank connection screens (banks.* messages). */
export function useBankLabels(): BankLabels {
  const intl = useIntl();
  const text = (id: string, defaultMessage: string, values?: Record<string, string>): string =>
    intl.formatMessage({ id, defaultMessage }, values);

  return {
    status(kind) {
      return text(`banks.status.${kind}`, STATUS_DEFAULTS[kind]);
    },
    outcome(outcome, bankName) {
      if (outcome === 'ok') {
        return text('banks.outcome.ok', OUTCOME_DEFAULTS.ok, { name: bankName });
      }

      return text(`banks.outcome.${outcome}`, OUTCOME_DEFAULTS[outcome]);
    },
    consent(state, expiresAt) {
      if (expiresAt === null || state.kind === 'disconnected' || state.kind === 'reconnect') {
        return null;
      }
      // The same day as the web card: the end date is a calendar date in UTC.
      const date = intl.formatDate(expiresAt, { dateStyle: 'medium', timeZone: 'UTC' });
      if (state.kind === 'expired') {
        return text('banks.list.expired', 'Access ended on {date}', { date });
      }
      if (state.kind === 'expiring') {
        return intl.formatMessage(
          {
            id: 'banks.list.expiring',
            defaultMessage:
              'Access ends on {date}, {days, plural, one {# day} other {# days}} left',
          },
          { date, days: state.daysLeft },
        );
      }

      return text('banks.list.expires', 'Access valid until {date}', { date });
    },
    reconnectLabel(name) {
      return text('banks.list.reconnectLabel', 'Reconnect: {name}', { name });
    },
    refreshLabel(name) {
      return text('banks.list.refreshLabel', 'Refresh now: {name}', { name });
    },
    addCompleting() {
      return text('banks.add.completing', 'Finishing the connection…');
    },
    emptyAction() {
      return text('banks.list.empty.cta', 'Connect a bank');
    },
    loadError() {
      return text('banks.list.loadError', 'Could not load your bank connections.');
    },
    add() {
      return text('banks.list.add', 'Add connection');
    },
    emptyTitle() {
      return text('banks.list.empty.title', 'No bank connections yet');
    },
    emptySubtitle() {
      return text(
        'banks.list.empty.subtitle',
        'Connect your bank to sync transactions automatically.',
      );
    },
    addLoading() {
      return text('banks.add.loading', 'Loading banks…');
    },
    addLoadError() {
      return text('banks.add.loadError', 'Could not load the list of banks.');
    },
    addEmpty() {
      return text('banks.add.empty', 'No banks found. Try a different search.');
    },
    addSearch() {
      return text('banks.add.search', 'Search banks');
    },
    addConnecting() {
      return text('banks.add.connecting', 'Opening your bank…');
    },
    pick(name) {
      return text('banks.add.pick', 'Connect {name}', { name });
    },
    reconnect() {
      return text('banks.list.reconnect', 'Reconnect');
    },
    refresh() {
      return text('banks.list.refresh', 'Refresh now');
    },
    refreshing() {
      return text('banks.list.refreshing', 'Updating…');
    },
    refreshError(name) {
      return text('banks.list.refreshError', 'Could not refresh {name}. Please try again.', {
        name,
      });
    },
    dismiss() {
      return text('banks.outcome.dismiss', 'Dismiss');
    },
    introTitle() {
      return text('banks.add.intro.title', 'What we will read');
    },
    introAccounts() {
      return text('banks.add.intro.accounts', 'Your accounts and balances');
    },
    introTransactions() {
      return text('banks.add.intro.transactions', 'Your transactions, read only');
    },
    introHistory() {
      return text('banks.add.intro.history', 'Up to the last 90 days of history');
    },
    introRedirect() {
      return text(
        'banks.add.intro.redirect',
        'You will go to your bank to approve access, then come back here.',
      );
    },
    introContinue() {
      return text('banks.add.intro.continue', 'Continue to your bank');
    },
    introContinueLabel(name) {
      return text('banks.add.intro.continueLabel', 'Continue to your bank: {name}', { name });
    },
    introCancel() {
      return text('banks.add.intro.cancel', 'Cancel');
    },
    introCancelLabel(name) {
      return text('banks.add.intro.cancelLabel', 'Cancel: {name}', { name });
    },
    bannerExpiring(name, days) {
      return intl.formatMessage(
        {
          id: 'banks.banner.expiring',
          defaultMessage:
            'Bank access for {name} ends in {days, plural, one {# day} other {# days}}',
        },
        { name, days },
      );
    },
    bannerAction() {
      return text('banks.banner.action', 'Renew access');
    },
    bannerActionLabel(name) {
      return text('banks.banner.actionLabel', 'Renew access: {name}', { name });
    },
    totpAction() {
      return text(
        'banks.outcome.requires_totp_enrollment.action',
        'Set up two-factor authentication',
      );
    },
  };
}

const STATUS_DEFAULTS: Readonly<Record<ConsentState['kind'], string>> = {
  active: 'Connected',
  expiring: 'Renewal due',
  expired: 'Access ended',
  reconnect: 'Reconnect needed',
  disconnected: 'Disconnected',
};

const OUTCOME_DEFAULTS: Readonly<Record<ConsentOutcome, string>> = {
  ok: '{name} connected.',
  error: 'The bank connection did not complete. Please try again.',
  cancelled: 'You closed the bank page before finishing. Nothing was connected.',
  requires_totp_enrollment: 'Set up two-factor authentication to connect a bank',
};
