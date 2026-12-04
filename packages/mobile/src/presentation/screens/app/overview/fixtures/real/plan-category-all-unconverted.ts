import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 3. The response bodies are unedited.
 * Request: GET /plans/01a240ba-7777-76c0-b2c2-97117db38c1e/dashboard, GET /plans/01a240ba-7777-76c0-b2c2-97117db38c1e, GET /plans/01a240ba-7777-76c0-b2c2-97117db38c1e/items (status 200).
 */
export const PLAN_CATEGORY_ALL_UNCONVERTED: CapturedPlan = {
  dashboard: {
    planId: '01a240ba-7777-76c0-b2c2-97117db38c1e',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'USD',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a240ba-777e-7000-bc97-239ebf0ac0a4',
        categoryId: '550e8400-e29b-41d4-a716-446655440000',
        direction: 'expense',
        planned: {
          amountMinor: '0',
          currency: 'USD',
        },
        actual: {
          amountMinor: '0',
          currency: 'USD',
        },
        remaining: {
          amountMinor: '0',
          currency: 'USD',
        },
        progressBand: 'ok',
        unconvertedActual: [
          {
            amountMinor: '1500',
            currency: 'PLN',
          },
        ],
        unconvertedPlanned: {
          amountMinor: '5000',
          currency: 'PLN',
        },
      },
    ],
    totalPlannedIncome: {
      amountMinor: '0',
      currency: 'USD',
    },
    totalActualIncome: {
      amountMinor: '0',
      currency: 'USD',
    },
    totalPlannedExpenses: {
      amountMinor: '0',
      currency: 'USD',
    },
    totalActualExpenses: {
      amountMinor: '0',
      currency: 'USD',
    },
    unplannedExpenses: {
      amountMinor: '0',
      currency: 'USD',
    },
    unplannedIncome: {
      amountMinor: '0',
      currency: 'USD',
    },
    net: {
      amountMinor: '0',
      currency: 'USD',
    },
    unconvertedIncome: [],
    unconvertedExpenses: [
      {
        amountMinor: '1500',
        currency: 'PLN',
      },
    ],
    asOf: '2026-12-04',
  },
  plan: {
    id: '01a240ba-7777-76c0-b2c2-97117db38c1e',
    name: 'personal USD',
    type: 'personal',
    ownerUserId: '01a240ba-7369-7d03-a96b-7219c86d8813',
    periodKind: 'monthly',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'USD',
    archivedAt: null,
    createdAt: '2026-12-04T11:04:51.806Z',
    updatedAt: '2026-12-04T11:04:51.806Z',
  },
  items: [
    {
      id: '01a240ba-777e-7000-bc97-239ebf0ac0a4',
      planId: '01a240ba-7777-76c0-b2c2-97117db38c1e',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '5000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T11:04:51.813Z',
      updatedAt: '2026-12-04T11:04:51.813Z',
    },
  ],
};
