import React from 'react';
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import type { HouseholdDashboardCategoryDto } from '@power-budget/shared-app/contract';
import { HouseholdAggregatesCardView } from '../HouseholdAggregatesCardView.js';
import { HouseholdCategoryDrillInView } from '../HouseholdCategoryDrillInView.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { HOUSEHOLD_ONE_CURRENCY } from '../../../../test/fixtures/real/household-one-currency.js';
import { HOUSEHOLD_TWO_CURRENCIES } from '../../../../test/fixtures/real/household-two-currencies.js';

/** A category of a household dashboard captured from the real backend. */
function captured(
  response: typeof HOUSEHOLD_ONE_CURRENCY,
  categoryName: string,
): HouseholdDashboardCategoryDto {
  const found = response.categories.find((c) => c.categoryName === categoryName);
  if (found === undefined) {
    throw new Error(`${categoryName} is not in the captured household dashboard`);
  }

  return found;
}

/**
 * The backend answers one privacy level per category; the other levels only change what the
 * member may see, so the level is the single field set here to cover all three.
 */
function atLevel(
  category: HouseholdDashboardCategoryDto,
  privacyLevel: HouseholdDashboardCategoryDto['privacyLevel'],
): HouseholdDashboardCategoryDto {
  return { ...category, privacyLevel };
}

const ONE = captured(HOUSEHOLD_ONE_CURRENCY, 'Groceries');
const TWO = captured(HOUSEHOLD_TWO_CURRENCIES, 'Groceries');
const CONVERTED = captured(HOUSEHOLD_ONE_CURRENCY, 'Travel');

function noteText(): string {
  return (screen.getByRole('note').textContent ?? '').replace(/\s/g, ' ');
}

describe('household category unconverted marker (FX-001 AC2, AC5)', () => {
  it('drill-in names one currency left out of the total', () => {
    renderWithProviders(
      <HouseholdCategoryDrillInView
        loading={false}
        error={null}
        category={atLevel(ONE, 'full_detail')}
      />,
    );

    expect(noteText()).toBe(
      'Not converted: €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
  });

  it('drill-in lists several currencies', () => {
    renderWithProviders(
      <HouseholdCategoryDrillInView loading={false} error={null} category={TWO} />,
    );

    expect(noteText()).toContain('Not converted: €5.00 and $12.00.');
  });

  it('shows nothing when the category fully converted', () => {
    renderWithProviders(
      <HouseholdCategoryDrillInView loading={false} error={null} category={CONVERTED} />,
    );

    expect(screen.queryByRole('note')).toBeNull();
  });

  it.each(['total_only', 'total_with_counts', 'full_detail'] as const)(
    'the shared list marks a %s category',
    (level) => {
      renderWithProviders(
        <HouseholdAggregatesCardView
          plans={[{ id: 'plan-1', name: 'October' }]}
          selectedPlanId="plan-1"
          categories={[atLevel(TWO, level)]}
          loading={false}
          error={null}
          onSelectPlan={() => undefined}
        />,
      );

      expect(noteText()).toContain('Not converted: €5.00 and $12.00.');
    },
  );
});
