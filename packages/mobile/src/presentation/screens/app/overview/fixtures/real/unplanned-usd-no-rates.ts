import type { UnplannedTransactionPageDto } from '@power-budget/shared-app/contract';

/**
 * Captured from the real backend (the dashboard.integration.spec.ts app: Fastify inject on Testcontainers Postgres) on 2026-12-04 for FX-001B round 2. The response bodies are unedited.
 * Request: GET /plans/01a2409f-839a-7506-8b39-c237c1ef56b9/dashboard/unplanned?direction=expense (status 200).
 */
export const UNPLANNED_USD_NO_RATES: UnplannedTransactionPageDto = {
  items: [
    {
      id: '01a2409f-8474-7d58-a0c5-f47ebec89810',
      description: 'Coffee',
      amountMinor: '-1500',
      currency: 'PLN',
      occurredOn: '2026-09-20',
      accountId: '01a2409f-81a4-7352-90c9-ed86cbd7d8d6',
      source: 'bank_sync',
      unconverted: true,
    },
  ],
  nextCursor: null,
};
