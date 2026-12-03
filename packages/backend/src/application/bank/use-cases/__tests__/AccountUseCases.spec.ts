import { describe, expect, it } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { BankAccountId, HouseholdId, UserId } from '@power-budget/core';
import type { Account, ManualAccount } from '../../../../domain/bank/entities.js';
import type { AccountRepository } from '../../../../domain/bank/ports.js';
import { CreateManualAccountUseCase } from '../CreateManualAccountUseCase.js';
import { ListAccountsUseCase } from '../ListAccountsUseCase.js';
import { SetAccountPersonalUseCase } from '../SetAccountPersonalUseCase.js';
import { AccountNotFoundError } from '../../../../domain/bank/errors.js';
import type {
  OverBudgetEvaluator,
  PendingOverBudgetEmails,
} from '../../../../domain/notifications/ports.js';

const HOUSEHOLD = HouseholdId.of('01890a5d-ac96-774b-bcce-b302099a8057');
const USER = UserId.of('01890a5d-ac96-774b-bcce-b302099a8058');
const ACCOUNT_ID = '01890a5d-ac96-774b-bcce-b302099a8059';

const cash: ManualAccount = {
  id: BankAccountId.of(ACCOUNT_ID),
  householdId: HOUSEHOLD,
  ownerUserId: USER,
  kind: 'manual',
  name: 'Cash',
  currency: 'PLN',
  isPersonal: false,
  createdAt: new Date('2026-10-21T10:00:00.000Z'),
};

describe('ListAccountsUseCase', () => {
  it("lists only the caller's own accounts in the household", async () => {
    const repo = createMock<AccountRepository>();
    const accounts: Account[] = [cash];
    repo.listOwned.mockResolvedValue(accounts);

    await expect(
      new ListAccountsUseCase(repo).execute({ userId: USER, householdId: HOUSEHOLD }),
    ).resolves.toBe(accounts);

    expect(repo.listOwned).toHaveBeenCalledWith(USER, { householdId: HOUSEHOLD });
  });
});

describe('CreateManualAccountUseCase', () => {
  it('creates a manual account owned by the caller, with a trimmed name', async () => {
    const repo = createMock<AccountRepository>();
    repo.createManual.mockResolvedValue(cash);

    await expect(
      new CreateManualAccountUseCase(repo, { next: () => ACCOUNT_ID }).execute({
        userId: USER,
        householdId: HOUSEHOLD,
        name: '  Cash ',
        currency: 'PLN',
      }),
    ).resolves.toBe(cash);

    expect(repo.createManual).toHaveBeenCalledWith(
      {
        id: ACCOUNT_ID,
        householdId: HOUSEHOLD,
        ownerUserId: USER,
        name: 'Cash',
        currency: 'PLN',
      },
      { householdId: HOUSEHOLD },
    );
  });
});

describe('SetAccountPersonalUseCase (ACC-001)', () => {
  it.each([true, false])(
    'sets isPersonal=%s on the caller own account and re-checks the household plans',
    async (isPersonal) => {
      const repo = createMock<AccountRepository>();
      const overBudget = createMock<OverBudgetEvaluator>();
      const pending = createMock<PendingOverBudgetEmails>();
      pending.withHouseholdLock.mockImplementation((_householdId, work) => work());
      const updated: ManualAccount = { ...cash, isPersonal };
      repo.setPersonal.mockResolvedValue(updated);
      overBudget.evaluateHousehold.mockResolvedValue(true);

      await expect(
        new SetAccountPersonalUseCase(repo, pending, overBudget).execute({
          userId: USER,
          householdId: HOUSEHOLD,
          accountId: cash.id,
          isPersonal,
        }),
      ).resolves.toBe(updated);

      expect(repo.setPersonal).toHaveBeenCalledWith(cash.id, USER, isPersonal, {
        householdId: HOUSEHOLD,
      });
      expect(pending.discardForHousehold).toHaveBeenCalledWith(HOUSEHOLD);
      expect(overBudget.evaluateHousehold).toHaveBeenCalledWith({ householdId: HOUSEHOLD });
    },
  );

  it('answers not found and re-checks nothing when the account is not the caller own', async () => {
    const repo = createMock<AccountRepository>();
    const overBudget = createMock<OverBudgetEvaluator>();
    const pending = createMock<PendingOverBudgetEmails>();
    pending.withHouseholdLock.mockImplementation((_householdId, work) => work());
    repo.setPersonal.mockResolvedValue(null);

    await expect(
      new SetAccountPersonalUseCase(repo, pending, overBudget).execute({
        userId: USER,
        householdId: HOUSEHOLD,
        accountId: cash.id,
        isPersonal: true,
      }),
    ).rejects.toThrow(AccountNotFoundError);

    expect(pending.discardForHousehold).not.toHaveBeenCalled();
    expect(overBudget.evaluateHousehold).not.toHaveBeenCalled();
  });
});
