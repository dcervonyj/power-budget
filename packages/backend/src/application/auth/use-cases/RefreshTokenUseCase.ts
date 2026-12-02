import type { UserId, HouseholdId } from '@power-budget/core';
import type {
  HouseholdRepository,
  UserRepository,
  JwtAccessTokenIssuer,
  RefreshTokenStore,
} from '../../../domain/auth/ports.js';
import { InvalidCredentialsError } from '../../../domain/auth/errors.js';

export interface RefreshTokenInput {
  readonly refreshToken: string;
}

export interface RefreshTokenOutput {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly userId: UserId;
}

export class RefreshTokenUseCase {
  constructor(
    private readonly userRepo: UserRepository,
    private readonly householdRepo: HouseholdRepository,
    private readonly jwtIssuer: JwtAccessTokenIssuer,
    private readonly refreshTokenStore: RefreshTokenStore,
  ) {}

  async execute(input: RefreshTokenInput): Promise<RefreshTokenOutput> {
    const rotated = await this.refreshTokenStore.rotate(input.refreshToken);
    if (rotated === null) {
      throw new InvalidCredentialsError();
    }

    // An account claim moved the user's session version on: the token predates it (AUTH-002).
    const user = await this.userRepo.findById(rotated.userId);
    if (user === null || user.sessionVersion !== rotated.sessionVersion) {
      throw new InvalidCredentialsError();
    }

    const household = await this.householdRepo.findByUserId(rotated.userId);
    const householdId: HouseholdId | null = household !== null ? household.id : null;

    const accessToken = this.jwtIssuer.issue({
      userId: rotated.userId,
      householdId,
      sessionVersion: user.sessionVersion,
    });

    return { accessToken, refreshToken: rotated.newToken, userId: rotated.userId };
  }
}
