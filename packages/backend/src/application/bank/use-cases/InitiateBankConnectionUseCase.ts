import { BankConnectionId, type UserId, type HouseholdId } from '@power-budget/core';
import type { BankProvider, BankId } from '../../../domain/bank/entities.js';
import type {
  BankConnectionRepository,
  BankConnectorRegistry,
} from '../../../domain/bank/ports.js';
import type { IdGenerator } from '../../../domain/shared/ports.js';
import type { TotpSecretRepository } from '../../../domain/auth/ports.js';
import { BankConnectionAlreadyActiveError } from '../../../domain/bank/errors.js';
import { TotpEnrollmentRequiredError } from '../../../domain/auth/errors.js';

export interface InitiateBankConnectionInput {
  readonly userId: UserId;
  readonly householdId: HouseholdId;
  readonly provider: BankProvider;
  readonly bankId: BankId;
  readonly redirectUri: string;
  readonly client?: 'web' | 'mobile';
}

export interface InitiateBankConnectionOutput {
  readonly consentUrl: string;
  readonly connectionId: BankConnectionId;
}

export class InitiateBankConnectionUseCase {
  constructor(
    private readonly connectionRepo: BankConnectionRepository,
    private readonly registry: BankConnectorRegistry,
    private readonly totpSecretRepo: TotpSecretRepository,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: InitiateBankConnectionInput): Promise<InitiateBankConnectionOutput> {
    const totpSecret = await this.totpSecretRepo.findByUser(input.userId);
    if (!totpSecret?.verifiedAt) {
      throw new TotpEnrollmentRequiredError();
    }

    const existing = await this.connectionRepo.findActiveByUserAndBank(
      input.userId,
      input.bankId,
      input.provider,
    );
    if (existing !== null) {
      throw new BankConnectionAlreadyActiveError();
    }

    const connector = this.registry.resolve(input.provider);
    const connectionId = BankConnectionId.of(this.ids.next());
    const { consentUrl, externalConsentRef } = await connector.initiateConsent({
      connectionId,
      userId: input.userId,
      bankId: input.bankId,
      redirectUri: input.redirectUri,
      client: input.client,
      historyDays: 90,
    });

    await this.connectionRepo.create({
      id: connectionId,
      householdId: input.householdId,
      userId: input.userId,
      provider: input.provider,
      bankId: input.bankId,
      externalConsentRef,
    });

    return { consentUrl, connectionId };
  }
}
