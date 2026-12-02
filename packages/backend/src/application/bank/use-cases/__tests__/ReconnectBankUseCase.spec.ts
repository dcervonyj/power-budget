import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { BankConnectionId, HouseholdId, UserId, EncryptedString } from '@power-budget/core';
import type {
  BankConnector,
  BankConnectionRepository,
  BankConnectorRegistry,
} from '../../../../domain/bank/ports.js';
import type { BankConnection } from '../../../../domain/bank/entities.js';
import { BankConnectionInvalidStateError } from '../../../../domain/bank/errors.js';
import { ReconnectBankUseCase } from '../ReconnectBankUseCase.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const HOUSEHOLD_ID = HouseholdId.of('01900000-0000-7000-8000-000000000002');
const CONNECTION_ID = BankConnectionId.of('01900000-0000-7000-8000-000000000003');

function makeConnection(overrides: Partial<BankConnection>): BankConnection {
  return {
    id: CONNECTION_ID,
    householdId: HOUSEHOLD_ID,
    userId: USER_ID,
    provider: 'enable_banking',
    bankId: 'PL:PKO',
    externalConsentRef: 'old-ref',
    encryptedConsent: EncryptedString.of('enc'),
    expiresAt: null,
    status: 'reconnect_required',
    disconnectedAt: null,
    needsAttendedSync: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('ReconnectBankUseCase (BNK-006)', () => {
  let connectionRepo: ReturnType<typeof createMock<BankConnectionRepository>>;
  let connector: ReturnType<typeof createMock<BankConnector>>;
  let useCase: ReconnectBankUseCase;

  beforeEach(() => {
    connectionRepo = createMock<BankConnectionRepository>();
    connector = createMock<BankConnector>();
    const registry = createMock<BankConnectorRegistry>();
    registry.resolve.mockReturnValue(connector);
    useCase = new ReconnectBankUseCase(connectionRepo, registry);
  });

  const input = {
    connectionId: CONNECTION_ID,
    householdId: HOUSEHOLD_ID,
    userId: USER_ID,
    redirectUri: 'https://app.test/callback',
  };

  it('starts a new Enable Banking authorisation on the same connection', async () => {
    connectionRepo.findById.mockResolvedValue(makeConnection({}));
    connector.initiateConsent.mockResolvedValue({
      consentUrl: 'https://bank.test/auth',
      externalConsentRef: 'new-ref',
    });
    connectionRepo.setConsentRef.mockResolvedValue(undefined);

    const result = await useCase.execute(input);

    expect(result).toEqual({ consentUrl: 'https://bank.test/auth' });
    expect(connector.initiateConsent).toHaveBeenCalledExactlyOnceWith({
      connectionId: CONNECTION_ID,
      userId: USER_ID,
      bankId: 'PL:PKO',
      redirectUri: 'https://app.test/callback',
      historyDays: 90,
    });
    expect(connectionRepo.setConsentRef).toHaveBeenCalledExactlyOnceWith(CONNECTION_ID, 'new-ref', {
      householdId: HOUSEHOLD_ID,
    });
  });

  it('turns a provider that cannot renew in place into a client error with its message', async () => {
    connectionRepo.findById.mockResolvedValue(makeConnection({ provider: 'wise_personal' }));
    connector.refreshConsent.mockRejectedValue(new Error('Wise tokens do not expire'));

    await expect(useCase.execute(input)).rejects.toEqual(
      new BankConnectionInvalidStateError('Wise tokens do not expire'),
    );
  });
});
