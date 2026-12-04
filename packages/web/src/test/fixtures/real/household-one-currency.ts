import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 3. The response bodies are unedited.
 * Request: GET /households/01a240ba-786e-71d3-bcb5-ec007baff553/dashboard?planId=01a240ba-79b8-73b8-9602-474ef2f572f7 (status 200).
 */
export const HOUSEHOLD_ONE_CURRENCY: HouseholdDashboardResponseDto = {
  planId: '01a240ba-79b8-73b8-9602-474ef2f572f7',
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
          transactionId: '01a240ba-79d5-7de4-81f8-00c65fb88c37',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a240ba-79d3-79f6-a075-05f69d6a589b',
          merchantName: null,
          description: 'Market',
          amountMinor: '-20000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-05',
        },
      ],
    },
    {
      categoryId: '01a240ba-79c7-7a28-ab45-8bd11e13dbe1',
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
