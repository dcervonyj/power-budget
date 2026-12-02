import type { UserId, HouseholdId, BankConnectionId } from '@power-budget/core';
import type {
  BankConnectionRepository,
  BankConnectorRegistry,
} from '../../../domain/bank/ports.js';
import {
  BankConnectionNotFoundError,
  BankConnectionForbiddenError,
  BankConnectionInvalidStateError,
  BankConnectorError,
} from '../../../domain/bank/errors.js';

export interface ReconnectBankInput {
  readonly connectionId: BankConnectionId;
  readonly householdId: HouseholdId;
  readonly userId: UserId;
  readonly redirectUri: string;
}

export interface ReconnectBankOutput {
  readonly consentUrl: string;
}

export class ReconnectBankUseCase {
  constructor(
    private readonly connectionRepo: BankConnectionRepository,
    private readonly registry: BankConnectorRegistry,
  ) {}

  async execute(input: ReconnectBankInput): Promise<ReconnectBankOutput> {
    const connection = await this.connectionRepo.findById(input.connectionId, {
      householdId: input.householdId,
    });
    if (connection === null) {
      throw new BankConnectionNotFoundError();
    }
    if (connection.userId !== input.userId) {
      throw new BankConnectionForbiddenError();
    }
    if (
      connection.status !== 'expired' &&
      connection.status !== 'disconnected' &&
      connection.status !== 'reconnect_required'
    ) {
      throw new BankConnectionInvalidStateError(
        `Cannot reconnect a connection with status: ${connection.status}`,
      );
    }

    const connector = this.registry.resolve(connection.provider);
    if (connection.provider === 'enable_banking') {
      // A consent session cannot be extended: the owner authorises again, and the callback
      // (state bound to this connection id) lands the new consent on the same connection.
      const { consentUrl, externalConsentRef } = await connector.initiateConsent({
        connectionId: connection.id,
        userId: connection.userId,
        bankId: connection.bankId,
        redirectUri: input.redirectUri,
        historyDays: 90,
      });
      await this.connectionRepo.setConsentRef(connection.id, externalConsentRef, {
        householdId: input.householdId,
      });

      return { consentUrl };
    }

    try {
      const { consentUrl } = await connector.refreshConsent(connection.id);

      return { consentUrl };
    } catch (error) {
      // A provider that cannot renew in place says so: a client error with the reason, never a 500.
      if (error instanceof Error && !(error instanceof BankConnectorError)) {
        throw new BankConnectionInvalidStateError(error.message);
      }
      throw error;
    }
  }
}
