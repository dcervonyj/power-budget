import { useIntl } from 'react-intl';
import type { BankConnectionStatusDto } from '@power-budget/shared-app/contract';
import type { ConsentOutcome } from '../../../../application/bank/BankConnectionsStore.js';

export interface BankLabels {
  status(status: BankConnectionStatusDto): string;
  outcome(outcome: ConsentOutcome): string;
  expires(date: Date): string;
  loadError(): string;
  retry(): string;
  add(): string;
  emptyTitle(): string;
  emptySubtitle(): string;
  addTitle(): string;
  addLoading(): string;
  addLoadError(): string;
  addEmpty(): string;
  addSearch(): string;
  addConnecting(): string;
  pick(name: string): string;
  dismiss(): string;
  reconnect(): string;
  refresh(): string;
  refreshing(): string;
  refreshError(): string;
}

/** i18n strings of the bank connection screens (banks.* messages). */
export function useBankLabels(): BankLabels {
  const intl = useIntl();
  const text = (id: string, defaultMessage: string, values?: Record<string, string>): string =>
    intl.formatMessage({ id, defaultMessage }, values);

  return {
    status(status) {
      return text(`banks.status.${status}`, STATUS_DEFAULTS[status]);
    },
    outcome(outcome) {
      return text(`banks.outcome.${outcome}`, OUTCOME_DEFAULTS[outcome]);
    },
    expires(date) {
      return text('banks.list.expires', 'Valid until {date}', {
        date: intl.formatDate(date, { dateStyle: 'medium' }),
      });
    },
    loadError() {
      return text('banks.list.loadError', 'Could not load your bank connections.');
    },
    retry() {
      return text('banks.list.retry', 'Try again');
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
        'Connect your bank to automatically sync transactions',
      );
    },
    addTitle() {
      return text('banks.add.title', 'Pick your bank');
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
      return text('banks.list.refresh', 'Refresh');
    },
    refreshing() {
      return text('banks.list.refreshing', 'Updating…');
    },
    refreshError() {
      return text(
        'banks.list.refreshError',
        'Could not refresh this connection. Please try again.',
      );
    },
    dismiss() {
      return text('banks.outcome.dismiss', 'Dismiss');
    },
  };
}

const STATUS_DEFAULTS: Readonly<Record<BankConnectionStatusDto, string>> = {
  active: 'Active',
  expired: 'Expired',
  disconnected: 'Disconnected',
  reconnect_required: 'Reconnect needed',
};

const OUTCOME_DEFAULTS: Readonly<Record<ConsentOutcome, string>> = {
  ok: 'Bank connected.',
  error: 'The bank connection did not complete. Please try again.',
  cancelled: 'You closed the bank page before finishing. Nothing was connected.',
};
