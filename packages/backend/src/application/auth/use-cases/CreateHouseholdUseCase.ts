// eslint-disable-next-line no-restricted-imports -- CLN-061 allow-list (temporary, see eslint.layers.js)
import { uuidv7 } from 'uuidv7';
import { HouseholdId, type UserId } from '@power-budget/core';
import type { Household, NewHousehold } from '../../../domain/auth/entities.js';
import type { HouseholdRepository, UserRepository } from '../../../domain/auth/ports.js';
import {
  AlreadyInHouseholdError,
  EmailNotVerifiedError,
  UserNotFoundError,
} from '../../../domain/auth/errors.js';

export interface CreateHouseholdInput {
  readonly userId: UserId;
  readonly name: string;
  readonly baseCurrency?: string;
}

export class CreateHouseholdUseCase {
  constructor(
    private readonly householdRepo: HouseholdRepository,
    private readonly userRepo: UserRepository,
  ) {}

  async execute(input: CreateHouseholdInput): Promise<Household> {
    const user = await this.userRepo.findById(input.userId);
    if (user === null) {
      throw new UserNotFoundError();
    }
    if (user.emailVerifiedAt === null) {
      throw new EmailNotVerifiedError();
    }

    const existingHousehold = await this.householdRepo.findByUserId(input.userId);
    if (existingHousehold !== null) {
      throw new AlreadyInHouseholdError();
    }

    const householdId = HouseholdId.of(uuidv7());
    const newHousehold: NewHousehold = {
      id: householdId,
      name: input.name,
      baseCurrency: input.baseCurrency ?? 'PLN',
    };

    const household = await this.householdRepo.create(newHousehold);
    await this.householdRepo.addMember(householdId, input.userId, 'owner');

    return household;
  }
}
