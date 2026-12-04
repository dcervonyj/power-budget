import React from 'react';
import { IntlProvider } from 'react-intl';
import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '../../../../theme/index.js';
import { MESSAGES, plain } from '../../../../glass/atoms/__tests__/glassTestUtils.js';
import fxEn from '../../../../../../assets/locales/en/fx.json';
import fxPl from '../../../../../../assets/locales/pl/fx.json';
import fxRu from '../../../../../../assets/locales/ru/fx.json';
import fxUk from '../../../../../../assets/locales/uk/fx.json';
import overviewEn from '../../../../../../assets/locales/en/overview.json';
import overviewPl from '../../../../../../assets/locales/pl/overview.json';
import { OverviewView } from '../OverviewView.js';
import {
  PLAN_CATEGORY_ALL_UNCONVERTED,
  PLAN_CONVERTED,
  PLAN_MANY_CATEGORIES,
  PLAN_MIXED,
  PLAN_RUB_NO_RATES,
  PLAN_USD_NO_RATES,
  modelOf,
} from '../unconvertedFixtures.js';
import type { OverviewModel } from '../overviewModel.js';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const LOCALE_MESSAGES = {
  en: { ...MESSAGES.en, ...overviewEn, ...fxEn },
  pl: { ...MESSAGES.pl, ...overviewPl, ...fxPl },
  ru: { ...MESSAGES.ru, ...fxRu },
  uk: { ...MESSAGES.uk, ...fxUk },
} as const;

async function renderOverview(
  model: OverviewModel,
  locale: keyof typeof LOCALE_MESSAGES = 'en',
): Promise<void> {
  await render(
    <ThemeProvider>
      <IntlProvider locale={locale} messages={LOCALE_MESSAGES[locale]}>
        <OverviewView
          model={model}
          loading={false}
          refreshing={false}
          error={null}
          noActivePlan={false}
          plans={[]}
          selectedPlanId={model.planId}
          toSortCount={null}
          sync={null}
          onSelectPlan={jest.fn()}
          onRefresh={jest.fn()}
          onRetry={jest.fn()}
          onOpenToSort={jest.fn()}
        />
      </IntlProvider>
    </ThemeProvider>,
  );
}

function texts(testId: string): string[] {
  return screen.queryAllByTestId(testId).map((node) => plain(String(node.props.children)));
}

describe('Overview unconverted marker on real backend responses (FX-001 AC2, AC5)', () => {
  it('shows no marker when every amount converted', async () => {
    await renderOverview(modelOf(PLAN_CONVERTED));

    expect(screen.queryByTestId('overview-unconverted')).toBeNull();
    expect(screen.queryByText(/Not converted/)).toBeNull();
  });

  it('names a transaction left out on its category and in the totals, in its own currency', async () => {
    await renderOverview(modelOf(PLAN_MIXED));

    expect(texts('category-unconverted-actual')).toEqual([
      'Not converted: €5.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    ]);
    expect(screen.getByText(/^Spending not converted: .*€12\.00\./)).toBeTruthy();
    expect(screen.getByText(/^Income not converted: .*€3\.00\./)).toBeTruthy();
  });

  it('shows a category whose plan amount is not converted, and the unplanned spending apart', async () => {
    await renderOverview(modelOf(PLAN_USD_NO_RATES));

    expect(texts('category-unconverted-planned')).toEqual([
      'Planned amount not converted: zł 50.00. There is no exchange rate, so this is left out of the planned totals.',
    ]);
    expect(screen.getByText(/^Spending not converted: .*15\.00\./)).toBeTruthy();
  });

  it('names the spending of a category that has nothing converted at all, in its own currency', async () => {
    await renderOverview(modelOf(PLAN_CATEGORY_ALL_UNCONVERTED));

    expect(texts('category-unconverted-actual')).toEqual([
      'Not converted: zł 15.00. There is no exchange rate for the transaction date, so this is left out of the totals.',
    ]);
    expect(texts('category-unconverted-planned')).toHaveLength(1);
  });

  it('keeps the marker on a category that is only listed after "Show all"', async () => {
    await renderOverview(modelOf(PLAN_MANY_CATEGORIES));
    expect(screen.queryByTestId('category-unconverted-actual')).toBeNull();

    await userEvent.press(screen.getByTestId('overview-categories-toggle'));

    expect(texts('category-unconverted-actual')).toHaveLength(1);
    expect(screen.getByText(/^Not converted: €5\.00\./)).toBeTruthy();
  });

  it('renders a RUB-base plan without an error (AC3 screens)', async () => {
    await renderOverview(modelOf(PLAN_RUB_NO_RATES));

    expect(screen.getByText(PLAN_RUB_NO_RATES.plan.name)).toBeTruthy();
    expect(screen.queryByTestId('overview-error')).toBeNull();
    expect(texts('category-unconverted-planned')).toHaveLength(1);
    expect(screen.getByText(/^Spending not converted: .*15\.00\./)).toBeTruthy();
  });

  it.each([
    ['pl', /^Nieprzeliczone wydatki: .*12,00/],
    ['ru', /^Расходы не конвертированы: .*12,00/],
    ['uk', /^Витрати не конвертовано: .*12,00/],
  ] as const)('reads in %s', async (locale, expected) => {
    await renderOverview(modelOf(PLAN_MIXED), locale);

    expect(screen.getByText(expected)).toBeTruthy();
  });
});
