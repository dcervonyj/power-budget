import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /households/01a2409f-a19b-7125-bd1f-d3c55b247e2b/dashboard?planId=01a2409f-ab8c-7fd7-9614-952f3612688a (status 200).
 */
export const HOUSEHOLD_ONE_CURRENCY: HouseholdDashboardResponseDto = {
  planId: '01a2409f-ab8c-7fd7-9614-952f3612688a',
  categories: [
    {
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      categoryName: 'Groceries',
      privacyLevel: 'total_only',
      totalAmountMinor: '19200',
      currency: 'PLN',
      transactionCount: 2,
      unconverted: [
        {
          amountMinor: '500',
          currency: 'EUR',
        },
      ],
      transactions: [
        {
          transactionId: '01a2409f-ad0e-73c6-9d4b-d447baf07f51',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a2409f-ad06-707d-b11d-ec8b50205253',
          merchantName: null,
          description: 'Market',
          amountMinor: '-20000',
          currency: 'PLN',
          bookedAt: '2026-09-05',
        },
      ],
    },
    {
      categoryId: '01a2409f-ac79-7f5c-bb98-cef40694407c',
      categoryName: 'Travel',
      privacyLevel: 'total_only',
      totalAmountMinor: '0',
      currency: 'PLN',
      transactionCount: 0,
      unconverted: [],
      transactions: [],
    },
  ],
};
