import { describe, it, expect } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import {
  BankAccountId,
  FxRateId,
  HouseholdId,
  IsoDate,
  IsoDateTime,
  PlanId,
  TransactionId,
  UserId,
} from '@power-budget/core';
import type { FxRateRepository } from '../../../domain/fx/index.js';
import { PlanFxRatesLoader } from '../plan-fx-rates.js';
import { testUuid } from '../../../test/doubles/testUuid.js';
import type { Plan } from '../../../domain/plans/entities.js';
import type {
  PlanRepository,
  UnplannedTransactionItem,
  UnplannedTransactionReader,
} from '../../../domain/plans/ports.js';
import {
  GetUnplannedTransactionsUseCase,
  UNPLANNED_DEFAULT_LIMIT,
  UNPLANNED_MAX_LIMIT,
} from './GetUnplannedTransactionsUseCase.js';

const HH = HouseholdId.of('01900000-b56d-7643-8d0f-31b1680a84b6');
const ANN = UserId.of('01900000-df75-7d2d-8df4-707b8b171d37');
const PLAN = PlanId.of('01900000-9df3-7cd5-8459-d2fb1d3f0b7c');

const PLAN_ROW: Plan = {
  id: PLAN,
  householdId: HH,
  ownerUserId: null,
  name: 'October',
  type: 'household',
  periodKind: 'monthly',
  period: { start: IsoDate.of('2026-10-01'), end: IsoDate.of('2026-10-31') },
  baseCurrency: 'PLN',
  archivedAt: null,
  createdAt: IsoDateTime.of('2026-10-01T00:00:00Z'),
  updatedAt: IsoDateTime.of('2026-10-01T00:00:00Z'),
};

function setup(): {
  useCase: GetUnplannedTransactionsUseCase;
  reader: ReturnType<typeof createMock<UnplannedTransactionReader>>;
  fxRepo: ReturnType<typeof createMock<FxRateRepository>>;
} {
  const plans = createMock<PlanRepository>();
  plans.findById.mockResolvedValue(PLAN_ROW);
  const reader = createMock<UnplannedTransactionReader>();
  reader.list.mockResolvedValue({ items: [], nextCursor: null });

  const fxRepo = createMock<FxRateRepository>();
  fxRepo.listBetween.mockResolvedValue([
    {
      id: FxRateId.of('01900000-94c9-799f-880a-403271315132'),
      baseCurrency: 'EUR',
      quoteCurrency: 'PLN',
      rate: '4.25',
      rateDate: IsoDate.of('2026-10-09'),
      source: 'ecb',
      fetchedAt: IsoDateTime.of('2026-10-09T16:00:00Z'),
    },
  ]);

  return {
    useCase: new GetUnplannedTransactionsUseCase(plans, reader, new PlanFxRatesLoader(fxRepo)),
    reader,
    fxRepo,
  };
}

function row(name: string, currency: string, occurredOn: string): UnplannedTransactionItem {
  return {
    id: TransactionId.of(testUuid(name)),
    description: name,
    amountMinor: -1_000n,
    currency,
    occurredOn: IsoDate.of(occurredOn),
    accountId: BankAccountId.of('01900000-998a-733e-8778-f641457f6a29'),
    source: 'bank',
  };
}

describe('GetUnplannedTransactionsUseCase', () => {
  it("lists the caller's own transactions of the plan period", async () => {
    const { useCase, reader } = setup();

    await useCase.execute({
      planId: PLAN,
      householdId: HH,
      userId: ANN,
      direction: 'expense',
      cursor: 'abc',
      limit: 20,
    });

    expect(reader.list).toHaveBeenCalledWith({
      householdId: HH,
      ownerUserId: ANN,
      // ACC-001: PLAN_ROW is a household plan.
      includePersonalAccounts: false,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      direction: 'expense',
      cursor: 'abc',
      limit: 20,
    });
  });

  it("includes the caller's personal accounts for the caller's own personal plan (ACC-001)", async () => {
    const plans = createMock<PlanRepository>();
    plans.findById.mockResolvedValue({ ...PLAN_ROW, type: 'personal', ownerUserId: ANN });
    const reader = createMock<UnplannedTransactionReader>();
    reader.list.mockResolvedValue({ items: [], nextCursor: null });

    await new GetUnplannedTransactionsUseCase(
      plans,
      reader,
      new PlanFxRatesLoader(createMock<FxRateRepository>()),
    ).execute({
      planId: PLAN,
      householdId: HH,
      userId: ANN,
      direction: 'income',
    });

    expect(reader.list).toHaveBeenCalledWith({
      householdId: HH,
      ownerUserId: ANN,
      includePersonalAccounts: true,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      direction: 'income',
      cursor: undefined,
      limit: UNPLANNED_DEFAULT_LIMIT,
    });
  });

  it('marks only the rows with no rate published on or before their booking date as unconverted', async () => {
    const { useCase, reader } = setup();
    reader.list.mockResolvedValue({
      items: [
        row('pln', 'PLN', '2026-10-25'),
        row('eur-weekend', 'EUR', '2026-10-11'), // Sunday: Friday's rate
        row('eur-old-rate', 'EUR', '2026-10-17'), // the rate is 8 days old, still the nearest previous
        row('eur-before-rates', 'EUR', '2026-10-05'), // no rate published on or before it
        row('usd', 'USD', '2026-10-09'),
        row('unknown', 'XXX', '2026-10-09'),
      ],
      nextCursor: 'next',
    });

    const page = await useCase.execute({
      planId: PLAN,
      householdId: HH,
      userId: ANN,
      direction: 'expense',
    });

    expect(page.nextCursor).toBe('next');
    expect(page.items.map((item) => [item.description, item.unconverted])).toEqual([
      ['pln', false],
      ['eur-weekend', false],
      ['eur-old-rate', false],
      ['eur-before-rates', true],
      ['usd', true],
      ['unknown', true],
    ]);
    expect(page.items[1]).toMatchObject({ amountMinor: -1_000n, currency: 'EUR' });
  });

  it('loads no rates when every row is in the base currency', async () => {
    const { useCase, reader, fxRepo } = setup();
    reader.list.mockResolvedValue({ items: [row('pln', 'PLN', '2026-10-25')], nextCursor: null });

    const page = await useCase.execute({
      planId: PLAN,
      householdId: HH,
      userId: ANN,
      direction: 'expense',
    });

    expect(page.items[0]!.unconverted).toBe(false);
    expect(fxRepo.listBetween).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, UNPLANNED_DEFAULT_LIMIT],
    [0, UNPLANNED_DEFAULT_LIMIT],
    [-5, UNPLANNED_DEFAULT_LIMIT],
    [2.5, UNPLANNED_DEFAULT_LIMIT],
    [UNPLANNED_MAX_LIMIT + 1, UNPLANNED_MAX_LIMIT],
    [100_000, UNPLANNED_MAX_LIMIT],
  ])('clamps limit %s to %s', async (limit, expected) => {
    const { useCase, reader } = setup();

    await useCase.execute({
      planId: PLAN,
      householdId: HH,
      userId: ANN,
      direction: 'income',
      limit,
    });

    expect(reader.list.mock.calls[0]![0].limit).toBe(expected);
  });
});
