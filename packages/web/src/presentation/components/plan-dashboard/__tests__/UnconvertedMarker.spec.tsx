import { createMock } from '@golevelup/ts-vitest';
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type {
  PlanDashboardResponseDto,
  UnplannedTransactionPageDto,
} from '@power-budget/shared-app/contract';
import {
  PlanDashboardStore,
  type PlanDashboardPlans,
} from '../../../../application/dashboard/PlanDashboardStore.js';
import type { CatalogueCategories } from '../../../../application/catalogue/ReferenceCatalogue.js';
import { catalogueFor } from '../../../../test/referenceCatalogue.js';
import { PlanDashboardView } from '../PlanDashboardView.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { CATEGORIES, EMPTY_PAGE, apiError } from '../../../../test/dashboardFixtures.js';
import {
  UNPLANNED_WITH_UNCONVERTED,
  allUnconverted,
  converted,
  mixed,
  plan,
} from '../../../../test/unconvertedFixtures.js';

async function mount(
  response: PlanDashboardResponseDto | Error,
  unplanned: UnplannedTransactionPageDto = EMPTY_PAGE,
): Promise<void> {
  const currency = response instanceof Error ? 'PLN' : response.baseCurrency;
  const api = createMock<PlanDashboardPlans>({
    get: vi.fn().mockResolvedValue(plan(currency)),
    dashboard:
      response instanceof Error
        ? vi.fn().mockRejectedValue(response)
        : vi.fn().mockResolvedValue(response),
    listItems: vi.fn().mockResolvedValue([]),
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
      createMock<CatalogueCategories>({ list: vi.fn().mockResolvedValue(CATEGORIES) }),
    ),
  );
  await store.load('plan-fx');
  renderWithProviders(<PlanDashboardView store={store} onRetry={vi.fn()} toSortCount={null} />);
}

function notes(): string[] {
  return screen.queryAllByRole('note').map((note) => (note.textContent ?? '').replace(/\s/g, ' '));
}

describe('plan dashboard unconverted marker (FX-001 AC2, AC5)', () => {
  it('shows no marker when every amount converted', async () => {
    await mount(converted('PLN'));

    expect(notes()).toEqual([]);
    expect(screen.queryByText(/Not converted/)).toBeNull();
  });

  it('names a transaction left out, on the line and in the totals, in its own currency', async () => {
    await mount(mixed('PLN'));

    const groceries = screen.getByRole('article', { name: 'Groceries' });
    expect(within(groceries).getByRole('note')).toHaveTextContent(
      'Not converted: $12.00 and €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(notes()).toContain(
      'Spending not converted: $12.00 and €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(screen.getAllByText(/Spending not converted/)).toHaveLength(1);
    expect(screen.queryByText(/Income not converted/)).toBeNull();
  });

  it('reads with one currency as a single amount', async () => {
    const response = mixed('PLN');
    await mount({
      ...response,
      unconvertedExpenses: [{ amountMinor: '1200', currency: 'USD' }],
    });

    expect(notes()).toContain(
      'Spending not converted: $12.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
  });

  it('shows an item with nothing converted: no amount, a plan amount and income named apart', async () => {
    await mount(allUnconverted('PLN'));

    const groceries = screen.getByRole('article', { name: 'Groceries' });
    expect(
      within(groceries)
        .getAllByRole('note')
        .map((n) => n.textContent),
    ).toEqual([
      'Not converted: $25.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
      'Planned amount not converted: $100.00. There is no exchange rate, so this is left out of the planned totals.',
    ]);
    expect(notes()).toContain(
      'Income not converted: $70.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('marks an unplanned transaction with no rate and leaves the converted one alone', async () => {
    await mount(converted('PLN'), UNPLANNED_WITH_UNCONVERTED);

    const hotel = screen.getByText('Hotel').closest('li');
    const bakery = screen.getByText('Bakery').closest('li');
    if (hotel === null || bakery === null) {
      throw new Error('unplanned rows not rendered');
    }
    expect(within(hotel).getByRole('note')).toHaveTextContent(
      'Not converted: there is no exchange rate for this date, so it is left out of the totals.',
    );
    expect(within(bakery).queryByRole('note')).toBeNull();
  });

  it('renders a RUB-base plan without an error (AC3 screens)', async () => {
    await mount(mixed('RUB'));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: 'October' })).toBeInTheDocument();
    expect(screen.getByText('Amounts in RUB', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Groceries' })).toHaveTextContent('Not converted');
  });

  it('still shows the fx_unavailable error when another path answers 503', async () => {
    await mount(apiError(503, 'fx_rate_unavailable'));

    expect(screen.getByRole('alert')).toHaveTextContent('Exchange rates are not available');
  });
});
