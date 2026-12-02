import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId, HouseholdId } from '@power-budget/core';
import type {
  HouseholdRepository,
  UserRepository,
  JwtAccessTokenIssuer,
  RefreshTokenStore,
} from '../../../domain/auth/ports.js';
import { RefreshTokenUseCase } from './RefreshTokenUseCase.js';
import { InvalidCredentialsError } from '../../../domain/auth/errors.js';
import type { Household, User } from '../../../domain/auth/entities.js';

const TEST_USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const TEST_HOUSEHOLD_ID = HouseholdId.of('01900000-0000-7000-8000-000000000002');

function makeHousehold(): Household {
  return {
    id: TEST_HOUSEHOLD_ID,
    name: "alice's household",
    baseCurrency: 'PLN',
    createdAt: new Date(),
  };
}

describe('RefreshTokenUseCase', () => {
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let householdRepo: ReturnType<typeof createMock<HouseholdRepository>>;
  let jwtIssuer: ReturnType<typeof createMock<JwtAccessTokenIssuer>>;
  let refreshTokenStore: ReturnType<typeof createMock<RefreshTokenStore>>;
  let useCase: RefreshTokenUseCase;

  beforeEach(() => {
    userRepo = createMock<UserRepository>();
    userRepo.findById.mockResolvedValue(createMock<User>({ sessionVersion: 0 }));
    householdRepo = createMock<HouseholdRepository>();
    jwtIssuer = createMock<JwtAccessTokenIssuer>();
    refreshTokenStore = createMock<RefreshTokenStore>();
    useCase = new RefreshTokenUseCase(userRepo, householdRepo, jwtIssuer, refreshTokenStore);
  });

  it('rotates the refresh token and issues a new access token', async () => {
    refreshTokenStore.rotate.mockResolvedValue({
      userId: TEST_USER_ID,
      sessionVersion: 0,
      newToken: 'new-refresh-token',
    });
    householdRepo.findByUserId.mockResolvedValue(makeHousehold());
    jwtIssuer.issue.mockReturnValue('new-access-token');

    const result = await useCase.execute({ refreshToken: 'old-refresh-token' });

    expect(result.accessToken).toBe('new-access-token');
    expect(result.refreshToken).toBe('new-refresh-token');
    expect(result.userId).toBe(TEST_USER_ID);
    expect(jwtIssuer.issue).toHaveBeenCalledWith({
      userId: TEST_USER_ID,
      householdId: TEST_HOUSEHOLD_ID,
      sessionVersion: 0,
    });
  });

  it('rejects a token issued under an older session version (account claimed since)', async () => {
    userRepo.findById.mockResolvedValue(createMock<User>({ sessionVersion: 1 }));
    refreshTokenStore.rotate.mockResolvedValue({
      userId: TEST_USER_ID,
      sessionVersion: 0,
      newToken: 'new-refresh-token',
    });

    await expect(useCase.execute({ refreshToken: 'pre-claim-token' })).rejects.toThrow(
      InvalidCredentialsError,
    );
    expect(jwtIssuer.issue).not.toHaveBeenCalled();
  });

  it('rejects a token of a user that no longer exists', async () => {
    userRepo.findById.mockResolvedValue(null);
    refreshTokenStore.rotate.mockResolvedValue({
      userId: TEST_USER_ID,
      sessionVersion: 0,
      newToken: 'new-refresh-token',
    });

    await expect(useCase.execute({ refreshToken: 'orphan' })).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it('throws InvalidCredentialsError when refresh token is invalid or expired', async () => {
    refreshTokenStore.rotate.mockResolvedValue(null);

    await expect(useCase.execute({ refreshToken: 'bad-token' })).rejects.toThrow(
      InvalidCredentialsError,
    );
  });
});
