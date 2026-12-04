import type { HouseholdDashboardResponseDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 3, after the partner set the category to full_detail through PUT /categories/:id/privacy/:userId. The response body is unedited.
 * Request: GET /households/01a240bb-fc3e-7de3-aefa-e5267701261e/dashboard?planId=01a240bb-ff46-7f20-9654-9fd80fb9fc1b (status 200).
 */
export const HOUSEHOLD_ONE_CURRENCY_FULL_DETAIL: HouseholdDashboardResponseDto = {
  planId: '01a240bb-ff46-7f20-9654-9fd80fb9fc1b',
  categories: [
    {
      categoryId: '550e8400-e29b-41d4-a716-446655440000',
      categoryName: 'Groceries',
      privacyLevel: 'full_detail',
      totalAmountMinor: '19200',
      currency: 'PLN',
      transactionCount: 4,
      unconverted: [
        {
          amountMinor: '500',
          currency: 'EUR',
        },
      ],
      transactions: [
        {
          transactionId: '01a240bb-ff66-7368-b158-ae2a2d9012c0',
          merchantName: null,
          description: 'Market refund',
          amountMinor: '5000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-06',
        },
        {
          transactionId: '01a240bb-ff64-7b05-8b2d-9650800e200f',
          merchantName: null,
          description: 'Market',
          amountMinor: '-20000',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-05',
        },
        {
          transactionId: '01a240bb-ff6a-7b97-ba82-ad6b1f6a8e1c',
          merchantName: null,
          description: 'Bob secret',
          amountMinor: '-4200',
          currency: 'PLN',
          unconverted: false,
          bookedAt: '2026-09-10',
        },
        {
          transactionId: '01a240bb-ff71-749f-ac5f-2d966f0dde8a',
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
      categoryId: '01a240bb-ff54-7469-ba90-698d1bfdd801',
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
