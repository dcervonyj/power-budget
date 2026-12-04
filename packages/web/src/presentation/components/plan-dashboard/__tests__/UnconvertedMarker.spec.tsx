import { createMock } from '@golevelup/ts-vitest';
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { UnplannedTransactionPageDto } from '@power-budget/shared-app/contract';
import {
  PlanDashboardStore,
  type PlanDashboardPlans,
} from '../../../../application/dashboard/PlanDashboardStore.js';
import type { CatalogueCategories } from '../../../../application/catalogue/ReferenceCatalogue.js';
import { catalogueFor } from '../../../../test/referenceCatalogue.js';
import { PlanDashboardView } from '../PlanDashboardView.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { EMPTY_PAGE, apiError } from '../../../../test/dashboardFixtures.js';
import {
  PLAN_CATEGORY_ALL_UNCONVERTED,
  PLAN_CONVERTED,
  PLAN_MANY_CATEGORIES,
  PLAN_MIXED,
  PLAN_MULTI_ITEM,
  PLAN_RUB_NO_RATES,
  PLAN_USD_NO_RATES,
  UNPLANNED_MARKS,
  UNPLANNED_USD_NO_RATES,
  categoriesOf,
  type CapturedPlan,
} from '../../../../test/unconvertedFixtures.js';

const NAMES = ['Groceries', 'Travel', 'Health', 'Transport', 'Home'];

/** Mounts the view on a plan captured from the real backend (or on an API error). */
async function mount(
  captured: CapturedPlan | Error,
  unplanned: UnplannedTransactionPageDto = EMPTY_PAGE,
): Promise<void> {
  const failure = captured instanceof Error ? captured : null;
  const source = captured instanceof Error ? PLAN_CONVERTED : captured;
  const api = createMock<PlanDashboardPlans>({
    get: vi.fn().mockResolvedValue(source.plan),
    dashboard:
      failure === null
        ? vi.fn().mockResolvedValue(source.dashboard)
        : vi.fn().mockRejectedValue(failure),
    listItems: vi.fn().mockResolvedValue(source.items),
    unplanned: vi
      .fn()
      .mockImplementation((_planId: string, direction: string) =>
        Promise.resolve(direction === 'expense' ? unplanned : EMPTY_PAGE),
      ),
  });
  const store = new PlanDashboardStore(
    api,
    catalogueFor(
      { get: api.get, listItems: api.listItems },
      createMock<CatalogueCategories>({
        list: vi.fn().mockResolvedValue(categoriesOf(source, NAMES)),
      }),
    ),
  );
  await store.load(source.plan.id);
  renderWithProviders(<PlanDashboardView store={store} onRetry={vi.fn()} toSortCount={null} />);
}

function notes(): string[] {
  return screen.queryAllByRole('note').map((note) => (note.textContent ?? '').replace(/\s/g, ' '));
}

describe('plan dashboard unconverted marker on real backend responses (FX-001 AC2, AC5)', () => {
  it('shows no marker when every amount converted', async () => {
    await mount(PLAN_CONVERTED);

    expect(notes()).toEqual([]);
    expect(screen.queryByText(/Not converted/)).toBeNull();
  });

  it('names a transaction left out, on the category and in the totals, in its own currency', async () => {
    await mount(PLAN_MIXED);

    const groceries = screen.getByRole('article', { name: 'Groceries' });
    expect(within(groceries).getByRole('note')).toHaveTextContent(
      'Not converted: €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(notes()).toContain(
      'Spending not converted: €12.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(notes()).toContain(
      'Income not converted: €3.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(screen.getAllByText(/Spending not converted/)).toHaveLength(1);
  });

  it('marks the item of a multi-item category that left an amount out, and only that item', async () => {
    await mount(PLAN_MULTI_ITEM);

    const groceries = screen.getByRole('article', { name: 'Groceries' });
    const rows = within(groceries).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).queryByRole('note')).toBeNull();
    expect(rowNotes(rows[1])).toEqual([
      'Not converted: €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    ]);
    expect(rowNotes(rows[2])).toEqual([
      'Planned amount not converted: $100.00. There is no exchange rate, so this is left out of the planned totals.',
    ]);
    // The category keeps its own sum of both.
    expect(
      within(groceries)
        .getAllByRole('note')
        .filter((note) => note.closest('li') === null)
        .map((note) => note.textContent),
    ).toEqual([
      'Not converted: €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
      'Planned amount not converted: $100.00. There is no exchange rate, so this is left out of the planned totals.',
    ]);
  });

  it('shows an item with nothing converted: no amount, the plan amount named apart', async () => {
    await mount(PLAN_USD_NO_RATES);

    const groceries = screen.getByRole('article', { name: 'Groceries' });
    expect(
      within(groceries)
        .getAllByRole('note')
        .map((n) => (n.textContent ?? '').replace(/\s/g, ' ')),
    ).toEqual([
      'Planned amount not converted: zł 50.00. There is no exchange rate, so this is left out of the planned totals.',
    ]);
    expect(notes()).toContain(
      'Spending not converted: zł 15.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names the spending of a category that has nothing converted at all, on the category', async () => {
    await mount(PLAN_CATEGORY_ALL_UNCONVERTED);

    const groceries = screen.getByRole('article', { name: 'Groceries' });
    expect(
      within(groceries)
        .getAllByRole('note')
        .map((n) => (n.textContent ?? '').replace(/\s/g, ' ')),
    ).toContain(
      'Not converted: zł 15.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
  });

  it('marks an unplanned transaction with no rate and leaves the converted ones alone', async () => {
    await mount(PLAN_CONVERTED, UNPLANNED_MARKS);

    const early = rowOf('Early taxi');
    expect(within(early).getByRole('note')).toHaveTextContent(
      'Not converted: there is no exchange rate for this date, so it is left out of the totals.',
    );
    expect(within(rowOf('Late taxi')).queryByRole('note')).toBeNull();
    expect(within(rowOf('Bob private taxi')).queryByRole('note')).toBeNull();
  });

  it('marks an unplanned transaction of a plan with no rates at all', async () => {
    await mount(PLAN_USD_NO_RATES, UNPLANNED_USD_NO_RATES);

    expect(within(rowOf('Coffee')).getByRole('note')).toHaveTextContent(
      'Not converted: there is no exchange rate for this date',
    );
  });

  it('keeps a category marker when the plan lists many categories', async () => {
    await mount(PLAN_MANY_CATEGORIES);

    const home = screen.getByRole('article', { name: 'Home' });
    expect(within(home).getByRole('note')).toHaveTextContent('Not converted: €5.00.');
    expect(screen.getAllByRole('article')).toHaveLength(5);
  });

  it('renders a RUB-base plan without an error (AC3 screens)', async () => {
    await mount(PLAN_RUB_NO_RATES);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: PLAN_RUB_NO_RATES.plan.name })).toBeInTheDocument();
    expect(screen.getByText('Amounts in RUB', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Groceries' })).toHaveTextContent('not converted');
  });

  it('still shows the fx_unavailable error when another path answers 503', async () => {
    await mount(apiError(503, 'fx_rate_unavailable'));

    expect(screen.getByRole('alert')).toHaveTextContent('Exchange rates are not available');
  });
});

function rowNotes(row: HTMLElement | undefined): (string | null)[] {
  if (row === undefined) {
    throw new Error('item row not rendered');
  }

  return within(row)
    .getAllByRole('note')
    .map((note) => note.textContent);
}

function rowOf(description: string): HTMLElement {
  const row = screen.getByText(description).closest('li');
  if (row === null) {
    throw new Error(`row of ${description} not rendered`);
  }

  return row;
}
