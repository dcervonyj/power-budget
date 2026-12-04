import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-9ada-7d8a-85a7-1c594a1ead90/dashboard (status 200).
 */
export const PLAN_RUB_NO_RATES: CapturedPlan = {
  dashboard: {
    planId: '01a2409f-9ada-7d8a-85a7-1c594a1ead90',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'RUB',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a2409f-9d56-7b9a-9b8d-d55630dbd47e',
        categoryId: '550e8400-e29b-41d4-a716-446655440000',
        direction: 'expense',
        planned: {
          amountMinor: '0',
          currency: 'RUB',
        },
        actual: {
          amountMinor: '0',
          currency: 'RUB',
        },
        remaining: {
          amountMinor: '0',
          currency: 'RUB',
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
      currency: 'RUB',
    },
    totalActualIncome: {
      amountMinor: '0',
      currency: 'RUB',
    },
    totalPlannedExpenses: {
      amountMinor: '0',
      currency: 'RUB',
    },
    totalActualExpenses: {
      amountMinor: '0',
      currency: 'RUB',
    },
    unplannedExpenses: {
      amountMinor: '0',
      currency: 'RUB',
    },
    unplannedIncome: {
      amountMinor: '0',
      currency: 'RUB',
    },
    net: {
      amountMinor: '0',
      currency: 'RUB',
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
    id: '01a2409f-9ada-7d8a-85a7-1c594a1ead90',
    name: 'personal RUB',
    type: 'personal',
    ownerUserId: '01a2409f-8950-7807-83b3-d97504387ca6',
    periodKind: 'monthly',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'RUB',
    archivedAt: null,
    createdAt: '2026-12-04T10:35:31.423Z',
    updatedAt: '2026-12-04T10:35:31.423Z',
  },
  items: [
    {
      id: '01a2409f-9d56-7b9a-9b8d-d55630dbd47e',
      planId: '01a2409f-9ada-7d8a-85a7-1c594a1ead90',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '5000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:35:32.066Z',
      updatedAt: '2026-12-04T10:35:32.066Z',
    },
  ],
};
