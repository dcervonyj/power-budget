import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-4bb9-7ed6-a8a6-010b233b1fd8/dashboard (status 200).
 */
export const PLAN_MANY_CATEGORIES: CapturedPlan = {
  dashboard: {
    planId: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'PLN',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a2409f-4c47-7faa-934a-59293ff1076e',
        categoryId: '550e8400-e29b-41d4-a716-446655440000',
        direction: 'expense',
        planned: {
          amountMinor: '100000',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '19200',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '80800',
          currency: 'PLN',
        },
        progressBand: 'ok',
        unconvertedActual: [],
        unconvertedPlanned: null,
      },
      {
        plannedItemId: '01a2409f-4e68-74eb-a635-ef940f22ffac',
        categoryId: '01a2409f-4c8e-7357-b826-a7a6f5831906',
        direction: 'expense',
        planned: {
          amountMinor: '42500',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '0',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '42500',
          currency: 'PLN',
        },
        progressBand: 'ok',
        unconvertedActual: [],
        unconvertedPlanned: null,
      },
      {
        plannedItemId: '01a2409f-5045-7483-aa95-f15523223305',
        categoryId: '01a2409f-4f4a-75e5-82db-0a2785ddbf1b',
        direction: 'expense',
        planned: {
          amountMinor: '30000',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '0',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '30000',
          currency: 'PLN',
        },
        progressBand: 'ok',
        unconvertedActual: [],
        unconvertedPlanned: null,
      },
      {
        plannedItemId: '01a2409f-5195-7d06-bdae-71af4e532a60',
        categoryId: '01a2409f-5142-76a0-91ff-f0bb564bf9ff',
        direction: 'expense',
        planned: {
          amountMinor: '20000',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '0',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '20000',
          currency: 'PLN',
        },
        progressBand: 'ok',
        unconvertedActual: [],
        unconvertedPlanned: null,
      },
      {
        plannedItemId: '01a2409f-5211-777b-968b-3ae7ca8eba6b',
        categoryId: '01a2409f-51f4-7c01-93af-cbea5318da26',
        direction: 'expense',
        planned: {
          amountMinor: '10000',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '0',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '10000',
          currency: 'PLN',
        },
        progressBand: 'ok',
        unconvertedActual: [
          {
            amountMinor: '500',
            currency: 'EUR',
          },
        ],
        unconvertedPlanned: null,
      },
    ],
    totalPlannedIncome: {
      amountMinor: '0',
      currency: 'PLN',
    },
    totalActualIncome: {
      amountMinor: '0',
      currency: 'PLN',
    },
    totalPlannedExpenses: {
      amountMinor: '202500',
      currency: 'PLN',
    },
    totalActualExpenses: {
      amountMinor: '19200',
      currency: 'PLN',
    },
    unplannedExpenses: {
      amountMinor: '8600',
      currency: 'PLN',
    },
    unplannedIncome: {
      amountMinor: '0',
      currency: 'PLN',
    },
    net: {
      amountMinor: '-27800',
      currency: 'PLN',
    },
    unconvertedIncome: [],
    unconvertedExpenses: [
      {
        amountMinor: '500',
        currency: 'EUR',
      },
    ],
    asOf: '2026-12-04',
  },
  plan: {
    id: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
    name: 'household PLN',
    type: 'household',
    ownerUserId: null,
    periodKind: 'monthly',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'PLN',
    archivedAt: null,
    createdAt: '2026-12-04T10:35:11.164Z',
    updatedAt: '2026-12-04T10:35:11.164Z',
  },
  items: [
    {
      id: '01a2409f-4c47-7faa-934a-59293ff1076e',
      planId: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '100000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:11.307Z',
      updatedAt: '2026-12-04T10:35:11.307Z',
    },
    {
      id: '01a2409f-4e68-74eb-a635-ef940f22ffac',
      planId: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
      categoryId: '01a2409f-4c8e-7357-b826-a7a6f5831906',
      direction: 'expense',
      amount: {
        amountMinor: '10000',
        currency: 'EUR',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:11.850Z',
      updatedAt: '2026-12-04T10:35:11.850Z',
    },
    {
      id: '01a2409f-5045-7483-aa95-f15523223305',
      planId: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
      categoryId: '01a2409f-4f4a-75e5-82db-0a2785ddbf1b',
      direction: 'expense',
      amount: {
        amountMinor: '30000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:12.327Z',
      updatedAt: '2026-12-04T10:35:12.327Z',
    },
    {
      id: '01a2409f-5195-7d06-bdae-71af4e532a60',
      planId: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
      categoryId: '01a2409f-5142-76a0-91ff-f0bb564bf9ff',
      direction: 'expense',
      amount: {
        amountMinor: '20000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:12.665Z',
      updatedAt: '2026-12-04T10:35:12.665Z',
    },
    {
      id: '01a2409f-5211-777b-968b-3ae7ca8eba6b',
      planId: '01a2409f-4bb9-7ed6-a8a6-010b233b1fd8',
      categoryId: '01a2409f-51f4-7c01-93af-cbea5318da26',
      direction: 'expense',
      amount: {
        amountMinor: '10000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:12.787Z',
      updatedAt: '2026-12-04T10:35:12.787Z',
    },
  ],
};
