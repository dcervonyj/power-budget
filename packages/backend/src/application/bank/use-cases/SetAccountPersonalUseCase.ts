import type { BankAccountId, HouseholdId, UserId } from '@power-budget/core';
import type { Account } from '../../../domain/bank/entities.js';
import { AccountNotFoundError } from '../../../domain/bank/errors.js';
import type { AccountRepository } from '../../../domain/bank/ports.js';
import type { OverBudgetEvaluator } from '../../../domain/notifications/ports.js';

export interface SetAccountPersonalInput {
  readonly userId: UserId;
  readonly householdId: HouseholdId;
  readonly accountId: BankAccountId;
  readonly isPersonal: boolean;
}

/**
 * ACC-001: the owner marks one of their accounts personal, or shares it again. Totals are
 * computed on read, so the change applies to every period at once (past ones included).
 * The household's plans are then re-checked: sharing an account again can push a shared
 * plan over a threshold. A partner's account answers "not found".
 */
export class SetAccountPersonalUseCase {
  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly overBudget: OverBudgetEvaluator,
  ) {}

  async execute(input: SetAccountPersonalInput): Promise<Account> {
    const account = await this.accountRepo.setPersonal(
      input.accountId,
      input.userId,
      input.isPersonal,
      { householdId: input.householdId },
    );
    if (account === null) {
      throw new AccountNotFoundError();
    }
    await this.overBudget.evaluateHousehold({ householdId: input.householdId });

    return account;
  }
}
