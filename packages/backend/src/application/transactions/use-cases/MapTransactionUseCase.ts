import type { TransactionId, PlannedItemId, UserId, HouseholdId } from '@power-budget/core';
import type {
  TransactionRepository,
  MappingRepository,
  TransferRepository,
} from '../../../domain/transactions/ports.js';
import type { OverBudgetEvaluator } from '../../../domain/notifications/ports.js';
import type { LearnMerchantRuleUseCase } from '../../categorisation/LearnMerchantRuleUseCase.js';
import {
  TransactionNotFoundError,
  AlreadyTransferError,
} from '../../../domain/transactions/errors.js';

export interface MapTransactionInput {
  readonly transactionId: TransactionId;
  readonly plannedItemId: PlannedItemId | null;
  readonly by: UserId;
  readonly householdId: HouseholdId;
}

export class MapTransactionUseCase {
  constructor(
    private readonly transactionRepo: TransactionRepository,
    private readonly mappingRepo: MappingRepository,
    private readonly transferRepo: TransferRepository,
    private readonly merchantMemory: LearnMerchantRuleUseCase,
    private readonly overBudget: OverBudgetEvaluator,
  ) {}

  async execute(input: MapTransactionInput): Promise<void> {
    // Only the account owner maps a transaction; a partner's reads as not found.
    const tx = await this.transactionRepo.findOwnedById(input.transactionId, input.by, {
      householdId: input.householdId,
    });
    if (tx === null) {
      throw new TransactionNotFoundError();
    }

    const scope = { householdId: input.householdId };
    const transfer = await this.transferRepo.findByTransaction(input.transactionId, scope);
    if (transfer !== null) {
      throw new AlreadyTransferError();
    }

    await this.mappingRepo.set(input.transactionId, input.plannedItemId, input.by, scope);
    if (input.plannedItemId !== null) {
      await this.merchantMemory.learnFromMapping({
        transaction: tx,
        plannedItemId: input.plannedItemId,
        by: input.by,
        householdId: input.householdId,
      });
      await this.overBudget.evaluatePlannedItems({
        householdId: input.householdId,
        plannedItemIds: [input.plannedItemId],
      });
    }
  }
}
