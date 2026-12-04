import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 3, after the partner set the category to total_with_counts through PUT /categories/:id/privacy/:userId. The response body is unedited.
 * Request: GET /households/01a240bc-0064-7e53-b311-f42e065c116a/dashboard?planId=01a240bc-01eb-7ba3-b364-ba61ce01dc36 (status 200).
 */
export const HOUSEHOLD_TWO_CURRENCIES_WITH_COUNTS: HouseholdDashboardResponseDto = {
  planId: '01a240bc-01eb-7ba3-b364-ba61ce01dc36',
  categories: [
    {
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      categoryName: 'Groceries',
      privacyLevel: 'total_with_counts',
      totalAmountMinor: '19200',
      currency: 'PLN',
      transactionCount: 5,
      unconverted: [
        {
          amountMinor: '500',
          currency: 'EUR',
        },
        {
          amountMinor: '1200',
          currency: 'USD',
        },
      ],
      transactions: [
        {
          transactionId: '01a240bc-0230-751e-9f52-288efbbde68a',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a240bc-022b-7697-97da-0fc925bc8ee5',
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
      categoryId: '01a240bc-0209-70f7-89c5-6b59fc7f8342',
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
