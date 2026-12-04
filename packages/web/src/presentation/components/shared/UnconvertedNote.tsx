import React from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import type { MoneyAmount } from '../../../domain/dashboard/PlanDashboard.js';
import { Icon } from '../../glass/atoms/Icon.js';
import { formatAmount } from '../../i18n/formatAmount.js';

/** What the amounts are: spending or income of a line or category, a plan amount, or a total. */
export type UnconvertedKind = 'actual' | 'planned' | 'income' | 'expenses';

export interface UnconvertedNoteProps {
  readonly kind: UnconvertedKind;
  /** One amount per original currency; nothing is rendered when empty. */
  readonly amounts: readonly MoneyAmount[];
}

const NOTE_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 6,
  margin: 0,
  fontSize: 'var(--pb-glass-type-small-web)',
  color: 'var(--pb-glass-dim)',
};

/**
 * FX-001: amounts with no exchange rate for their date are shown in their own currency and left
 * out of the totals. One or several currencies read as one list ("12,00 $ and 5,00 €").
 */
export function UnconvertedNote({ kind, amounts }: UnconvertedNoteProps): React.JSX.Element | null {
  const intl = useIntl();
  if (amounts.length === 0) {
    return null;
  }
  const values = {
    amounts: intl.formatList(
      amounts.map((amount) => formatAmount(amount, intl.locale)),
      { type: 'conjunction' },
    ),
  };

  return (
    <p role="note" style={NOTE_STYLE}>
      <Icon name="warning" size={16} />
      <span>
        <NoteText kind={kind} values={values} />
      </span>
    </p>
  );
}

/** The marker of one unplanned transaction that has no exchange rate for its date. */
export function UnconvertedRowMark(): React.JSX.Element {
  return (
    <span role="note" style={{ ...NOTE_STYLE }}>
      <Icon name="warning" size={16} />
      <FormattedMessage
        id="fx.unconverted.row"
        defaultMessage="Not converted: there is no exchange rate for this date, so it is left out of the totals."
      />
    </span>
  );
}

type NoteValues = { readonly amounts: string };

function NoteText({
  kind,
  values,
}: {
  kind: UnconvertedKind;
  values: NoteValues;
}): React.JSX.Element {
  switch (kind) {
    case 'actual':
      return (
        <FormattedMessage
          id="fx.unconverted.actual"
          defaultMessage="Not converted: {amounts}. There is no exchange rate for the transaction date, so this is left out of the totals."
          values={values}
        />
      );
    case 'planned':
      return (
        <FormattedMessage
          id="fx.unconverted.planned"
          defaultMessage="Planned amount not converted: {amounts}. There is no exchange rate, so this is left out of the planned totals."
          values={values}
        />
      );
    case 'income':
      return (
        <FormattedMessage
          id="fx.unconverted.income"
          defaultMessage="Income not converted: {amounts}. There is no exchange rate for the transaction date, so this is left out of the totals."
          values={values}
        />
      );
    case 'expenses':
      return (
        <FormattedMessage
          id="fx.unconverted.expenses"
          defaultMessage="Spending not converted: {amounts}. There is no exchange rate for the transaction date, so this is left out of the totals."
          values={values}
        />
      );
  }
}
