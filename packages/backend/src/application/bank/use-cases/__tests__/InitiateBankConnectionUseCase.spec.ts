import { SequentialIdGenerator } from '../../../../test/doubles/SequentialIdGenerator.js';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId, HouseholdId, BankConnectionId, EncryptedString } from '@power-budget/core';
import type {
  BankConnectionRepository,
  BankConnectorRegistry,
} from '../../../../domain/bank/ports.js';
import type { TotpSecretRepository } from '../../../../domain/auth/ports.js';
import type { BankConnection } from '../../../../domain/bank/entities.js';
import type { TotpSecret } from '../../../../domain/auth/entities.js';
import { InitiateBankConnectionUseCase } from '../InitiateBankConnectionUseCase.js';
import { BankConnectionAlreadyActiveError } from '../../../../domain/bank/errors.js';
import { TotpEnrollmentRequiredError } from '../../../../domain/auth/errors.js';

const TEST_USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const TEST_HOUSEHOLD_ID = HouseholdId.of('01900000-0000-7000-8000-000000000002');

function makeConnection(overrides?: Partial<BankConnection>): BankConnection {
  return {
    id: BankConnectionId.of('01900000-0000-7000-8000-000000000003'),
    householdId: TEST_HOUSEHOLD_ID,
    userId: TEST_USER_ID,
    provider: 'gocardless',
    bankId: 'PKO_PLPKOPPLPW',
    externalConsentRef: 'ref-123',
    encryptedConsent: null,
    expiresAt: null,
    status: 'active',
    disconnectedAt: null,
    needsAttendedSync: false,
    createdAt: new Date(),
    ...overrides,
  };
}

function makeTotp(verifiedAt: Date | null = new Date()): TotpSecret {
  return {
    userId: TEST_USER_ID,
    encryptedSecret: EncryptedString.of('enc-secret'),
    enrolledAt: new Date(),
    verifiedAt,
    lastUsedTimeStep: null,
    pendingEncryptedSecret: null,
  };
}

describe('InitiateBankConnectionUseCase', () => {
  let connectionRepo: ReturnType<typeof createMock<BankConnectionRepository>>;
  let registry: ReturnType<typeof createMock<BankConnectorRegistry>>;
  let totpSecretRepo: ReturnType<typeof createMock<TotpSecretRepository>>;
  let useCase: InitiateBankConnectionUseCase;

  beforeEach(() => {
    connectionRepo = createMock<BankConnectionRepository>();
    registry = createMock<BankConnectorRegistry>();
    totpSecretRepo = createMock<TotpSecretRepository>();
    useCase = new InitiateBankConnectionUseCase(
      connectionRepo,
      registry,
      totpSecretRepo,
      new SequentialIdGenerator(),
    );
  });

  it('creates a new connection and returns consentUrl and connectionId', async () => {
    totpSecretRepo.findByUser.mockResolvedValue(makeTotp());
    connectionRepo.findActiveByUserAndBank.mockResolvedValue(null);
    connectionRepo.create.mockResolvedValue(makeConnection());
    const initiateConsent = vi.fn().mockResolvedValue({
      consentUrl: 'https://mock.gocardless.test/consent?ref=ref-abc',
      externalConsentRef: 'ref-abc',
    });
    registry.resolve.mockReturnValue({
      provider: 'gocardless',
      listSupportedBanks: vi.fn(),
      initiateConsent,
      completeConsent: vi.fn(),
      listAccounts: vi.fn(),
      fetchTransactions: vi.fn(),
      fetchBalances: vi.fn(),
      getConsentStatus: vi.fn(),
      refreshConsent: vi.fn(),
      disconnect: vi.fn(),
    });

    const result = await useCase.execute({
      userId: TEST_USER_ID,
      householdId: TEST_HOUSEHOLD_ID,
      provider: 'gocardless',
      bankId: 'PKO_PLPKOPPLPW',
      redirectUri: 'https://app.test/callback',
    });

    expect(result.consentUrl).toBe('https://mock.gocardless.test/consent?ref=ref-abc');
    expect(result.connectionId).toBe(SequentialIdGenerator.idAt(1));
    expect(connectionRepo.create).toHaveBeenCalledOnce();
    const [created] = connectionRepo.create.mock.calls[0]!;
    expect(created.id).toBe(SequentialIdGenerator.idAt(1));
    expect(created.bankId).toBe('PKO_PLPKOPPLPW');
    expect(created.provider).toBe('gocardless');
    expect(created.externalConsentRef).toBe('ref-abc');
    expect(initiateConsent).toHaveBeenCalledWith({
      connectionId: SequentialIdGenerator.idAt(1),
      userId: TEST_USER_ID,
      bankId: 'PKO_PLPKOPPLPW',
      redirectUri: 'https://app.test/callback',
      historyDays: 90,
    });
  });

  it('passes the client that starts the consent to the connector', async () => {
    totpSecretRepo.findByUser.mockResolvedValue(makeTotp());
    connectionRepo.findActiveByUserAndBank.mockResolvedValue(null);
    connectionRepo.create.mockResolvedValue(makeConnection());
    const initiateConsent = vi
      .fn()
      .mockResolvedValue({ consentUrl: 'https://bank.test/consent', externalConsentRef: 'ref' });
    registry.resolve.mockReturnValue({
      provider: 'gocardless',
      listSupportedBanks: vi.fn(),
      initiateConsent,
      completeConsent: vi.fn(),
      listAccounts: vi.fn(),
      fetchTransactions: vi.fn(),
      fetchBalances: vi.fn(),
      getConsentStatus: vi.fn(),
      refreshConsent: vi.fn(),
      disconnect: vi.fn(),
    });

    await useCase.execute({
      userId: TEST_USER_ID,
      householdId: TEST_HOUSEHOLD_ID,
      provider: 'gocardless',
      bankId: 'PKO_PLPKOPPLPW',
      redirectUri: 'https://app.test/callback',
      client: 'mobile',
    });

    expect(initiateConsent).toHaveBeenCalledWith(expect.objectContaining({ client: 'mobile' }));
  });

  it('throws BankConnectionAlreadyActiveError when active connection exists', async () => {
    totpSecretRepo.findByUser.mockResolvedValue(makeTotp());
    connectionRepo.findActiveByUserAndBank.mockResolvedValue(makeConnection());

    await expect(
      useCase.execute({
        userId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        provider: 'gocardless',
        bankId: 'PKO_PLPKOPPLPW',
        redirectUri: 'https://app.test/callback',
      }),
    ).rejects.toThrow(BankConnectionAlreadyActiveError);

    expect(connectionRepo.create).not.toHaveBeenCalled();
  });

  it('throws TotpEnrollmentRequiredError when TOTP not enrolled', async () => {
    totpSecretRepo.findByUser.mockResolvedValue(null);

    await expect(
      useCase.execute({
        userId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        provider: 'gocardless',
        bankId: 'PKO_PLPKOPPLPW',
        redirectUri: 'https://app.test/callback',
      }),
    ).rejects.toThrow(TotpEnrollmentRequiredError);

    expect(connectionRepo.create).not.toHaveBeenCalled();
  });

  it('throws TotpEnrollmentRequiredError when TOTP enrolled but not verified', async () => {
    totpSecretRepo.findByUser.mockResolvedValue(makeTotp(null));

    await expect(
      useCase.execute({
        userId: TEST_USER_ID,
        householdId: TEST_HOUSEHOLD_ID,
        provider: 'gocardless',
        bankId: 'PKO_PLPKOPPLPW',
        redirectUri: 'https://app.test/callback',
      }),
    ).rejects.toThrow(TotpEnrollmentRequiredError);

    expect(connectionRepo.create).not.toHaveBeenCalled();
  });
});
