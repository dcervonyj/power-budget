import { describe, expect, it } from 'vitest';
import { UserId } from '@power-budget/core';
import { testUuid } from '../../../test/doubles/testUuid.js';
import { makeBankAccount } from '../../../test/doubles/transactions.js';
import { toBankAccountDto } from './bank.dto.js';
import { toAccountDto } from './accounts.dto.js';

describe('an account whose balance was never fetched (F14)', () => {
  it('is reported by the connection accounts endpoint with a null balance, not "0"', () => {
    expect(toBankAccountDto(makeBankAccount({ balanceMinor: null })).balanceMinor).toBeNull();
  });

  it('keeps a known balance, zero included, as a string', () => {
    expect(toBankAccountDto(makeBankAccount({ balanceMinor: 0n })).balanceMinor).toBe('0');
  });

  it('is reported by the accounts endpoint with a null balance', () => {
    const dto = toAccountDto({
      kind: 'bank',
      householdId: makeBankAccount().householdId,
      ownerUserId: UserId.of(testUuid('owner')),
      id: makeBankAccount().id,
      name: 'Main',
      currency: 'PLN',
      isPersonal: false,
      connectionId: makeBankAccount().connectionId,
      balance: null,
      lastSyncedAt: null,
      createdAt: new Date('2026-10-05T10:00:00.000Z'),
    });

    expect(dto.balance).toBeNull();
  });
});
