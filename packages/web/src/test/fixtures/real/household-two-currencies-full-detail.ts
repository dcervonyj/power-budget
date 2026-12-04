import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 3, after the partner set the category to full_detail through PUT /categories/:id/privacy/:userId. The response body is unedited.
 * Request: GET /households/01a240bc-03e6-72cc-b2ce-4f6145ed1920/dashboard?planId=01a240bc-0504-7f4f-85ca-b94e3531d839 (status 200).
 */
export const HOUSEHOLD_TWO_CURRENCIES_FULL_DETAIL: HouseholdDashboardResponseDto = {
  planId: '01a240bc-0504-7f4f-85ca-b94e3531d839',
  categories: [
    {
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      categoryName: 'Groceries',
      privacyLevel: 'full_detail',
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
          transactionId: '01a240bc-052d-7f62-8839-7cb90919770f',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a240bc-052b-7b62-9911-2bee65bc5f53',
          merchantName: null,
          description: 'Market',
          amountMinor: '-20000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-05',
        },
        {
          transactionId: '01a240bc-0532-7a76-9481-11b433af88a3',
          merchantName: null,
          description: 'Bob secret',
          amountMinor: '-4200',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-10',
        },
        {
          transactionId: '01a240bc-053f-739f-9665-dcc2817f198b',
          merchantName: null,
          description: 'Dollar groceries',
          amountMinor: '-1200',
          currency: 'USD',
          unconverted: true,
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a240bc-053c-7873-9142-91b0d1bbba00',
          merchantName: null,
          description: 'Early groceries',
          amountMinor: '-500',
          currency: 'EUR',
          unconverted: true,
          bookedAt: '2026-09-05',
        },
      ],
    },
    {
      categoryId: '01a240bc-0519-7491-890a-681580203935',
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
