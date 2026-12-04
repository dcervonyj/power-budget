import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-3007-79aa-8a00-a302b05edbf6/dashboard (status 200).
 */
export const PLAN_MULTI_ITEM: CapturedPlan = {
  dashboard: {
    planId: '01a2409f-3007-79aa-8a00-a302b05edbf6',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'PLN',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a2409f-3270-7244-aa81-892c80727b5e',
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
        plannedItemId: '01a2409f-357a-7ab5-98bd-ee66e1b6fb4b',
        categoryId: '01a2409f-342d-760d-b2f5-fda981fb461f',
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
        plannedItemId: '01a2409f-375e-7aab-b4c7-68b65cf8a6dd',
        categoryId: '550e8400-e29b-41d4-a716-446655440000',
        direction: 'expense',
        planned: {
          amountMinor: '50000',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '0',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '50000',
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
      {
        plannedItemId: '01a2409f-39d6-7e89-a450-31702e40907f',
        categoryId: '550e8400-e29b-41d4-a716-446655440000',
        direction: 'expense',
        planned: {
          amountMinor: '0',
          currency: 'PLN',
        },
        actual: {
          amountMinor: '0',
          currency: 'PLN',
        },
        remaining: {
          amountMinor: '0',
          currency: 'PLN',
        },
        progressBand: 'ok',
        unconvertedActual: [],
        unconvertedPlanned: {
          amountMinor: '10000',
          currency: 'USD',
        },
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
      amountMinor: '192500',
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
    id: '01a2409f-3007-79aa-8a00-a302b05edbf6',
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
    createdAt: '2026-12-04T10:35:04.114Z',
    updatedAt: '2026-12-04T10:35:04.114Z',
  },
  items: [
    {
      id: '01a2409f-3270-7244-aa81-892c80727b5e',
      planId: '01a2409f-3007-79aa-8a00-a302b05edbf6',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '100000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:04.691Z',
      updatedAt: '2026-12-04T10:35:04.691Z',
    },
    {
      id: '01a2409f-357a-7ab5-98bd-ee66e1b6fb4b',
      planId: '01a2409f-3007-79aa-8a00-a302b05edbf6',
      categoryId: '01a2409f-342d-760d-b2f5-fda981fb461f',
      direction: 'expense',
      amount: {
        amountMinor: '10000',
        currency: 'EUR',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:05.490Z',
      updatedAt: '2026-12-04T10:35:05.490Z',
    },
    {
      id: '01a2409f-375e-7aab-b4c7-68b65cf8a6dd',
      planId: '01a2409f-3007-79aa-8a00-a302b05edbf6',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '50000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:05.953Z',
      updatedAt: '2026-12-04T10:35:05.953Z',
    },
    {
      id: '01a2409f-39d6-7e89-a450-31702e40907f',
      planId: '01a2409f-3007-79aa-8a00-a302b05edbf6',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '10000',
        currency: 'USD',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:06.755Z',
      updatedAt: '2026-12-04T10:35:06.755Z',
    },
  ],
};
