import type { CapturedPlan } from './captured.js';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409e-e6d1-70c3-b82d-f1fd075ea3d3/dashboard (status 200).
 */
export const PLAN_CONVERTED: CapturedPlan = {
  dashboard: {
    planId: '01a2409e-e6d1-70c3-b82d-f1fd075ea3d3',
    period: {
      start: '2026-09-01',
      end: '2026-09-30',
    },
    baseCurrency: 'PLN',
    incomeLines: [],
    expenseLines: [
      {
        plannedItemId: '01a2409e-e8b5-7830-9adf-15e6cd014243',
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
        plannedItemId: '01a2409e-eb09-7850-aa03-60880267a512',
        categoryId: '01a2409e-e969-736d-847c-45ff17d9d5a6',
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
    unconvertedIncome: [],
    unconvertedExpenses: [],
    asOf: '2026-12-04',
  },
  plan: {
    id: '01a2409e-e6d1-70c3-b82d-f1fd075ea3d3',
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
    createdAt: '2026-12-04T10:34:45.357Z',
    updatedAt: '2026-12-04T10:34:45.357Z',
  },
  items: [
    {
      id: '01a2409e-e8b5-7830-9adf-15e6cd014243',
      planId: '01a2409e-e6d1-70c3-b82d-f1fd075ea3d3',
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      direction: 'expense',
      amount: {
        amountMinor: '100000',
        currency: 'PLN',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:34:45.723Z',
      updatedAt: '2026-12-04T10:34:45.723Z',
    },
    {
      id: '01a2409e-eb09-7850-aa03-60880267a512',
      planId: '01a2409e-e6d1-70c3-b82d-f1fd075ea3d3',
      categoryId: '01a2409e-e969-736d-847c-45ff17d9d5a6',
      direction: 'expense',
      amount: {
        amountMinor: '10000',
        currency: 'EUR',
      },
      note: null,
      matchHint: null,
      createdAt: '2026-12-04T10:34:46.316Z',
      updatedAt: '2026-12-04T10:34:46.316Z',
    },
  ],
};
