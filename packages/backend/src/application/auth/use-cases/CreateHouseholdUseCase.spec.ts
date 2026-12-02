import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId, HouseholdId } from '@power-budget/core';
import type { HouseholdRepository, UserRepository } from '../../../domain/auth/ports.js';
import { CreateHouseholdUseCase } from './CreateHouseholdUseCase.js';
import { AlreadyInHouseholdError, EmailNotVerifiedError } from '../../../domain/auth/errors.js';
import type { Household, User } from '../../../domain/auth/entities.js';

const USER_ID = UserId.of('01900000-c5ea-7715-854c-774daf7fab32');
const HH_ID = HouseholdId.of('01900000-4f02-71b0-8217-0a755747dab8');

function makeHousehold(): Household {
  return { id: HH_ID, name: 'Test HH', baseCurrency: 'PLN', createdAt: new Date() };
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    email: 'alice@example.com',
    displayName: 'alice',
    localePreference: null,
    defaultLocale: 'en',
    passwordHash: 'hashed',
    emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
    sessionVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('CreateHouseholdUseCase', () => {
  let householdRepo: ReturnType<typeof createMock<HouseholdRepository>>;
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let useCase: CreateHouseholdUseCase;

  beforeEach(() => {
    householdRepo = createMock<HouseholdRepository>();
    userRepo = createMock<UserRepository>();
    userRepo.findById.mockResolvedValue(makeUser());
    useCase = new CreateHouseholdUseCase(householdRepo, userRepo);
  });

  it('creates household and adds owner', async () => {
    householdRepo.findByUserId.mockResolvedValue(null);
    householdRepo.create.mockResolvedValue(makeHousehold());
    householdRepo.addMember.mockResolvedValue({
      householdId: HH_ID,
      userId: USER_ID,
      role: 'owner',
      joinedAt: new Date(),
    });

    const result = await useCase.execute({ userId: USER_ID, name: 'Test HH' });

    expect(result.name).toBe('Test HH');
    expect(householdRepo.create).toHaveBeenCalledOnce();
    expect(householdRepo.addMember).toHaveBeenCalledWith(
      householdRepo.create.mock.calls[0]?.[0].id,
      USER_ID,
      'owner',
    );
  });

  it('throws AlreadyInHouseholdError if user already has a household', async () => {
    householdRepo.findByUserId.mockResolvedValue(makeHousehold());

    await expect(useCase.execute({ userId: USER_ID, name: 'Another HH' })).rejects.toThrow(
      AlreadyInHouseholdError,
    );
  });

  it('refuses an unverified account', async () => {
    userRepo.findById.mockResolvedValue(makeUser({ emailVerifiedAt: null }));

    await expect(useCase.execute({ userId: USER_ID, name: 'Test HH' })).rejects.toThrow(
      EmailNotVerifiedError,
    );
    expect(householdRepo.create).not.toHaveBeenCalled();
  });
});
