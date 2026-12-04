import React from 'react';
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import type { HouseholdDashboardCategoryDto } from '@power-budget/shared-app/contract';
import { HouseholdAggregatesCardView } from '../HouseholdAggregatesCardView.js';
import { HouseholdCategoryDrillInView } from '../HouseholdCategoryDrillInView.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';

function category(
  privacyLevel: HouseholdDashboardCategoryDto['privacyLevel'],
  unconverted: HouseholdDashboardCategoryDto['unconverted'],
): HouseholdDashboardCategoryDto {
  return {
    categoryId: 'cat-1',
    categoryName: 'Groceries',
    privacyLevel,
    totalAmountMinor: '150000',
    currency: 'PLN',
    transactionCount: 4,
    unconverted,
  };
}

const USD = { amountMinor: '1200', currency: 'USD' };
const EUR = { amountMinor: '500', currency: 'EUR' };

function noteText(): string {
  return (screen.getByRole('note').textContent ?? '').replace(/\s/g, ' ');
}

describe('household category unconverted marker (FX-001 AC2, AC5)', () => {
  it('drill-in names one currency left out of the total', () => {
    renderWithProviders(
      <HouseholdCategoryDrillInView
        loading={false}
        error={null}
        category={category('full_detail', [USD])}
      />,
    );

    expect(noteText()).toBe(
      'Not converted: $12.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    );
  });

  it('drill-in lists several currencies', () => {
    renderWithProviders(
      <HouseholdCategoryDrillInView
        loading={false}
        error={null}
        category={category('total_only', [USD, EUR])}
      />,
    );

    expect(noteText()).toContain('Not converted: $12.00 and €5.00.');
  });

  it('shows nothing when the category fully converted', () => {
    renderWithProviders(
      <HouseholdCategoryDrillInView
        loading={false}
        error={null}
        category={category('full_detail', [])}
      />,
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
          categories={[category(level, [USD, EUR])]}
          loading={false}
          error={null}
          onSelectPlan={() => undefined}
        />,
      );

      expect(noteText()).toContain('Not converted: $12.00 and €5.00.');
    },
  );
});
