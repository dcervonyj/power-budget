import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /households/01a2409f-568b-70a1-af7a-12cd86c157e2/dashboard?planId=01a2409f-626e-7efc-a81b-16d9729dece6 (status 200).
 */
export const HOUSEHOLD_TWO_CURRENCIES: HouseholdDashboardResponseDto = {
  planId: '01a2409f-626e-7efc-a81b-16d9729dece6',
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
        {
          amountMinor: '1200',
          currency: 'USD',
        },
      ],
      transactions: [
        {
          transactionId: '01a2409f-686e-7276-8535-f11084512e07',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a2409f-6868-716b-ac82-5f3a37da9d7f',
          merchantName: null,
          description: 'Market',
          amountMinor: '-20000',
          currency: 'PLN',
          bookedAt: '2026-09-05',
        },
      ],
    },
    {
      categoryId: '01a2409f-662c-7d2a-9058-9c6a76404f25',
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
