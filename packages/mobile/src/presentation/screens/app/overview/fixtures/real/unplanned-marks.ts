import type { UnplannedTransactionPageDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-bda4-73c6-93e7-5b0197f019a4/dashboard/unplanned?direction=expense (status 200).
 */
export const UNPLANNED_MARKS: UnplannedTransactionPageDto = {
  items: [
    {
      id: '01a2409f-beaf-7a2a-bb7c-503e7f6d5936',
      description: 'Late taxi',
      amountMinor: '-700',
      currency: 'EUR',
      occurredOn: '2026-09-25',
      accountId: '01a2409f-be77-7349-9a6d-3816b21a5e25',
      source: 'bank_sync',
      unconverted: false,
    },
    {
      id: '01a2409f-be9f-781a-aef5-d0e17b11c089',
      description: 'Bob private taxi',
      amountMinor: '-2000',
      currency: 'EUR',
      occurredOn: '2026-09-12',
      accountId: '01a2409f-be77-7349-9a6d-3816b21a5e25',
      source: 'bank_sync',
      unconverted: false,
    },
    {
      id: '01a2409f-beb1-7f0a-8013-8fbda1cfcd86',
      description: 'Early taxi',
      amountMinor: '-700',
      currency: 'EUR',
      occurredOn: '2026-09-05',
      accountId: '01a2409f-be77-7349-9a6d-3816b21a5e25',
      source: 'bank_sync',
      unconverted: true,
    },
  ],
  nextCursor: null,
};
