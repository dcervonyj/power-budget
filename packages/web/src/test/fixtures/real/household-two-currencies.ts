import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 3. The response bodies are unedited.
 * Request: GET /households/01a240ba-7ab4-70dc-aece-1321e7f86bba/dashboard?planId=01a240ba-7bcb-7150-a590-8c82cbfe48f4 (status 200).
 */
export const HOUSEHOLD_TWO_CURRENCIES: HouseholdDashboardResponseDto = {
  planId: '01a240ba-7bcb-7150-a590-8c82cbfe48f4',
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
          transactionId: '01a240ba-7bec-7363-ae44-93aa2c6a034e',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a240ba-7bea-7259-be65-25ec0ceb8f64',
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
      categoryId: '01a240ba-7bdb-740b-92ae-a2509b16aea7',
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
