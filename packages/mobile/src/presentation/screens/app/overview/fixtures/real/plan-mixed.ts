import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-0ba5-712f-9428-a21648c926f0/dashboard (status 200).
 */
export const PLAN_MIXED: CapturedPlan = {
  dashboard: {
    planId: '01a2409f-0ba5-712f-9428-a21648c926f0',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'PLN',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a2409f-0bcd-76f7-967b-c1cc4c596f34',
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
        unconvertedActual: [
          {
            amountMinor: '500',
            currency: 'EUR',
          },
        ],
        unconvertedPlanned: null,
      },
      {
        plannedItemId: '01a2409f-0c36-7c3b-9cb5-23a122938ad1',
        categoryId: '01a2409f-0bf6-791f-a414-cf46fc2dcb9b',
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
      amountMinor: '142500',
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
    unconvertedIncome: [
      {
        amountMinor: '300',
        currency: 'EUR',
      },
    ],
    unconvertedExpenses: [
      {
        amountMinor: '1200',
        currency: 'EUR',
      },
    ],
    asOf: '2026-12-04',
  },
  plan: {
    id: '01a2409f-0ba5-712f-9428-a21648c926f0',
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
    createdAt: '2026-12-04T10:34:54.546Z',
    updatedAt: '2026-12-04T10:34:54.546Z',
  },
  items: [
    {
      id: '01a2409f-0bcd-76f7-967b-c1cc4c596f34',
      planId: '01a2409f-0ba5-712f-9428-a21648c926f0',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '100000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:34:54.585Z',
      updatedAt: '2026-12-04T10:34:54.585Z',
    },
    {
      id: '01a2409f-0c36-7c3b-9cb5-23a122938ad1',
      planId: '01a2409f-0ba5-712f-9428-a21648c926f0',
      categoryId: '01a2409f-0bf6-791f-a414-cf46fc2dcb9b',
      direction: 'expense',
      amount: {
        amountMinor: '10000',
        currency: 'EUR',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:34:54.781Z',
      updatedAt: '2026-12-04T10:34:54.781Z',
    },
  ],
};
