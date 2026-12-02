import { FixedClock } from '../../../../test/doubles/FixedClock.js';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId, HouseholdId, BankConnectionId, EncryptedString } from '@power-budget/core';
import type {
  BankConnectionRepository,
  BankConnectorRegistry,
} from '../../../../domain/bank/ports.js';
import type { AuditLogger } from '../../../../domain/audit/ports.js';
import type { BankConnection } from '../../../../domain/bank/entities.js';
import { DisconnectBankUseCase } from '../DisconnectBankUseCase.js';
import {
  BankConnectionNotFoundError,
  BankConnectionForbiddenError,
} from '../../../../domain/bank/errors.js';

const TEST_USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const OTHER_USER_ID = UserId.of('01900000-0000-7000-8000-000000000099');
const TEST_HOUSEHOLD_ID = HouseholdId.of('01900000-0000-7000-8000-000000000002');
const TEST_CONNECTION_ID = BankConnectionId.of('01900000-0000-7000-8000-000000000003');

function makeConnection(overrides?: Partial<BankConnection>): BankConnection {
  return {
    id: TEST_CONNECTION_ID,
    householdId: TEST_HOUSEHOLD_ID,
    userId: TEST_USER_ID,
    provider: 'gocardless',
    bankId: 'PKO_PLPKOPPLPW',
    externalConsentRef: 'ref-123',
    encryptedConsent: EncryptedString.of('encrypted-token'),
    expiresAt: null,
    status: 'active',
    disconnectedAt: null,
    needsAttendedSync: false,
    createdAt: new Date(),
    ...overrides,
  };
}

const NOW = '2026-10-26T09:30:00.000Z';

describe('DisconnectBankUseCase', () => {
  let connectionRepo: ReturnType<typeof createMock<BankConnectionRepository>>;
  let registry: ReturnType<typeof createMock<BankConnectorRegistry>>;
  let auditLogger: ReturnType<typeof createMock<AuditLogger>>;
  let useCase: DisconnectBankUseCase;
  let clock: FixedClock;

  beforeEach(() => {
    connectionRepo = createMock<BankConnectionRepository>();
    registry = createMock<BankConnectorRegistry>();
    auditLogger = createMock<AuditLogger>();
    clock = new FixedClock(NOW);
    useCase = new DisconnectBankUseCase(connectionRepo, registry, auditLogger, clock);
  });

  it('disconnects a connection and logs the audit event', async () => {
    connectionRepo.findById.mockResolvedValue(makeConnection());
    registry.resolve.mockReturnValue({
      provider: 'gocardless',
      listSupportedBanks: vi.fn(),
      initiateConsent: vi.fn(),
      completeConsent: vi.fn(),
      listAccounts: vi.fn(),
      fetchTransactions: vi.fn(),
      fetchBalances: vi.fn(),
      getConsentStatus: vi.fn(),
      refreshConsent: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
    });
    connectionRepo.markDisconnected.mockResolvedValue(undefined);
    auditLogger.log.mockResolvedValue(undefined);

    await useCase.execute({
      connectionId: TEST_CONNECTION_ID,
      householdId: TEST_HOUSEHOLD_ID,
      userId: TEST_USER_ID,
    });

    expect(connectionRepo.markDisconnected).toHaveBeenCalledExactlyOnceWith(
      TEST_CONNECTION_ID,
      new Date(NOW),
      { householdId: TEST_HOUSEHOLD_ID },
    );
    expect(auditLogger.log).toHaveBeenCalledOnce();
    const [event] = auditLogger.log.mock.calls[0]!;
    expect(event.action).toBe('bank.disconnected');
    expect(event.subjectId).toBe(TEST_CONNECTION_ID);
  });

  it('throws BankConnectionNotFoundError when connection does not exist', async () => {
    connectionRepo.findById.mockResolvedValue(null);

    await expect(
      useCase.execute({
        connectionId: TEST_CONNECTION_ID,
        householdId: TEST_HOUSEHOLD_ID,
        userId: TEST_USER_ID,
      }),
    ).rejects.toThrow(BankConnectionNotFoundError);
  });

  it('throws BankConnectionForbiddenError when user does not own the connection', async () => {
    connectionRepo.findById.mockResolvedValue(makeConnection({ userId: OTHER_USER_ID }));

    await expect(
      useCase.execute({
        connectionId: TEST_CONNECTION_ID,
        householdId: TEST_HOUSEHOLD_ID,
        userId: TEST_USER_ID,
      }),
    ).rejects.toThrow(BankConnectionForbiddenError);
  });

  it('skips provider disconnect when no consent token is stored', async () => {
    connectionRepo.findById.mockResolvedValue(makeConnection({ encryptedConsent: null }));
    connectionRepo.markDisconnected.mockResolvedValue(undefined);
    auditLogger.log.mockResolvedValue(undefined);

    await useCase.execute({
      connectionId: TEST_CONNECTION_ID,
      householdId: TEST_HOUSEHOLD_ID,
      userId: TEST_USER_ID,
    });

    expect(registry.resolve).not.toHaveBeenCalled();
    expect(connectionRepo.markDisconnected).toHaveBeenCalledOnce();
  });
});
