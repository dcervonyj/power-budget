import type { BankAccountId, HouseholdId, UserId } from '@power-budget/core';
import type { Account } from '../../../domain/bank/entities.js';
import { AccountNotFoundError } from '../../../domain/bank/errors.js';
import type { AccountRepository } from '../../../domain/bank/ports.js';
import type {
  OverBudgetEvaluator,
  PendingOverBudgetEmails,
} from '../../../domain/notifications/ports.js';

export interface SetAccountPersonalInput {
  readonly userId: UserId;
  readonly householdId: HouseholdId;
  readonly accountId: BankAccountId;
  readonly isPersonal: boolean;
}

/**
 * ACC-001: the owner marks one of their accounts personal, or shares it again. Totals are
 * computed on read, so the change applies to every period at once (past ones included).
 * Over-budget emails still queued are dropped (their amounts predate the change) and the
 * household's plans are then re-checked: sharing an account again can push a shared
 * plan over a threshold. A partner's account answers "not found".
 */
export class SetAccountPersonalUseCase {
  constructor(
    private readonly accountRepo: AccountRepository,
    private readonly pendingEmails: PendingOverBudgetEmails,
    private readonly overBudget: OverBudgetEvaluator,
  ) {}

  async execute(input: SetAccountPersonalInput): Promise<Account> {
    // One lock with the dispatcher: a claimed email is either sent before the flag changes
    // or finds its row discarded; it is never sent with the old amounts afterwards.
    const account = await this.pendingEmails.withHouseholdLock(input.householdId, () =>
      this.toggle(input),
    );
    await this.overBudget.evaluateHousehold({ householdId: input.householdId });

    return account;
  }

  private async toggle(input: SetAccountPersonalInput): Promise<Account> {
    const account = await this.accountRepo.setPersonal(
      input.accountId,
      input.userId,
      input.isPersonal,
      { householdId: input.householdId },
    );
    if (account === null) {
      throw new AccountNotFoundError();
    }
    // Emails queued before the change carry the old amounts: drop them, the re-check queues fresh ones.
    await this.pendingEmails.discardForHousehold(input.householdId);

    return account;
  }
}
