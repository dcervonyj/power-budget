import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId } from '@power-budget/core';
import type { FailedAttemptCounter, UserRepository } from '../../../domain/auth/ports.js';
import type { User } from '../../../domain/auth/entities.js';
import type { EmailVerificationMailer } from '../services/EmailVerificationMailer.js';
import {
  MAX_VERIFICATION_EMAILS_PER_WINDOW,
  ResendEmailVerificationUseCase,
} from './ResendEmailVerificationUseCase.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    email: 'alice@example.com',
    displayName: 'alice',
    localePreference: null,
    defaultLocale: 'en',
    passwordHash: 'hashed',
    emailVerifiedAt: null,
    sessionVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('ResendEmailVerificationUseCase', () => {
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let mailer: ReturnType<typeof createMock<EmailVerificationMailer>>;
  let counter: ReturnType<typeof createMock<FailedAttemptCounter>>;
  let useCase: ResendEmailVerificationUseCase;

  beforeEach(() => {
    userRepo = createMock<UserRepository>();
    mailer = createMock<EmailVerificationMailer>();
    counter = createMock<FailedAttemptCounter>();
    counter.increment.mockResolvedValue({ attempts: 1, secondsLeft: 3000 });
    useCase = new ResendEmailVerificationUseCase(userRepo, mailer, counter);
  });

  it('sends a fresh email to an unverified account', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await useCase.execute({ email: 'alice@example.com' });

    expect(mailer.send).toHaveBeenCalledWith(USER_ID);
  });

  it('stays silent for an unknown address (no enumeration)', async () => {
    userRepo.findByEmail.mockResolvedValue(null);

    await useCase.execute({ email: 'nobody@example.com' });

    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('stays silent for an already verified account', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser({ emailVerifiedAt: new Date() }));

    await useCase.execute({ email: 'alice@example.com' });

    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('drops requests past the hourly cap without an error', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());
    counter.increment.mockResolvedValue({
      attempts: MAX_VERIFICATION_EMAILS_PER_WINDOW + 1,
      secondsLeft: 100,
    });

    await useCase.execute({ email: 'alice@example.com' });

    expect(mailer.send).not.toHaveBeenCalled();
  });
});
