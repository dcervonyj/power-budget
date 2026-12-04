import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-839a-7506-8b39-c237c1ef56b9/dashboard (status 200).
 */
export const PLAN_USD_NO_RATES: CapturedPlan = {
  dashboard: {
    planId: '01a2409f-839a-7506-8b39-c237c1ef56b9',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'USD',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a2409f-8467-7a85-bdb3-f41830c2d189',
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
        unconvertedActual: [],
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
    id: '01a2409f-839a-7506-8b39-c237c1ef56b9',
    name: 'personal USD',
    type: 'personal',
    ownerUserId: '01a2409f-6f06-704f-a9b0-a404bc810db4',
    periodKind: 'monthly',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'USD',
    archivedAt: null,
    createdAt: '2026-12-04T10:35:25.464Z',
    updatedAt: '2026-12-04T10:35:25.464Z',
  },
  items: [
    {
      id: '01a2409f-8467-7a85-bdb3-f41830c2d189',
      planId: '01a2409f-839a-7506-8b39-c237c1ef56b9',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '5000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:25.670Z',
      updatedAt: '2026-12-04T10:35:25.670Z',
    },
  ],
};
