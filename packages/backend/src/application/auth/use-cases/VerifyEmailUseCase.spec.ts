import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId } from '@power-budget/core';
import type {
  EmailVerificationTokenRepository,
  PasswordHashing,
  UserRepository,
} from '../../../domain/auth/ports.js';
import type { User } from '../../../domain/auth/entities.js';
import {
  EmailVerificationExpiredError,
  InvalidCredentialsError,
} from '../../../domain/auth/errors.js';
import { hashVerificationToken } from '../services/EmailVerificationMailer.js';
import { VerifyEmailUseCase } from './VerifyEmailUseCase.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    email: 'alice@example.com',
    displayName: 'alice',
    localePreference: null,
    defaultLocale: 'en',
    passwordHash: 'stored-hash',
    emailVerifiedAt: null,
    sessionVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('VerifyEmailUseCase', () => {
  let tokenRepo: ReturnType<typeof createMock<EmailVerificationTokenRepository>>;
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let passwordHashing: ReturnType<typeof createMock<PasswordHashing>>;
  let useCase: VerifyEmailUseCase;

  beforeEach(() => {
    tokenRepo = createMock<EmailVerificationTokenRepository>();
    userRepo = createMock<UserRepository>();
    passwordHashing = createMock<PasswordHashing>();
    useCase = new VerifyEmailUseCase(tokenRepo, userRepo, passwordHashing);
  });

  it('checks the password, then spends the hashed token and verifies the user with a household', async () => {
    tokenRepo.find.mockResolvedValue({ userId: USER_ID });
    userRepo.findById.mockResolvedValue(makeUser());
    passwordHashing.verify.mockResolvedValue(true);
    tokenRepo.consumeAndVerify.mockResolvedValue({ userId: USER_ID });

    await useCase.execute({ token: 'raw-token', password: 'pw' });

    expect(passwordHashing.verify).toHaveBeenCalledWith('pw', 'stored-hash');
    expect(tokenRepo.consumeAndVerify).toHaveBeenCalledWith(
      hashVerificationToken('raw-token'),
      expect.any(Date),
      { id: expect.any(String), name: "alice's household", baseCurrency: 'PLN' },
    );
  });

  it('rejects a wrong password without spending the token', async () => {
    tokenRepo.find.mockResolvedValue({ userId: USER_ID });
    userRepo.findById.mockResolvedValue(makeUser());
    passwordHashing.verify.mockResolvedValue(false);

    await expect(useCase.execute({ token: 'raw-token', password: 'nope' })).rejects.toThrow(
      InvalidCredentialsError,
    );
    expect(tokenRepo.consumeAndVerify).not.toHaveBeenCalled();
  });

  it('rejects an account with no password (claimed or Google) without spending the token', async () => {
    tokenRepo.find.mockResolvedValue({ userId: USER_ID });
    userRepo.findById.mockResolvedValue(makeUser({ passwordHash: null }));

    await expect(useCase.execute({ token: 'raw-token', password: 'pw' })).rejects.toThrow(
      InvalidCredentialsError,
    );
    expect(tokenRepo.consumeAndVerify).not.toHaveBeenCalled();
  });

  it('rejects an unknown, used or expired token and verifies nobody', async () => {
    tokenRepo.find.mockResolvedValue(null);

    await expect(useCase.execute({ token: 'used', password: 'pw' })).rejects.toThrow(
      EmailVerificationExpiredError,
    );
    expect(tokenRepo.consumeAndVerify).not.toHaveBeenCalled();
  });

  it('rejects a token whose account is already verified', async () => {
    tokenRepo.find.mockResolvedValue({ userId: USER_ID });
    userRepo.findById.mockResolvedValue(makeUser({ emailVerifiedAt: new Date() }));

    await expect(useCase.execute({ token: 'raw', password: 'pw' })).rejects.toThrow(
      EmailVerificationExpiredError,
    );
    expect(tokenRepo.consumeAndVerify).not.toHaveBeenCalled();
  });

  it('reports an expired link when another request spent the token first', async () => {
    tokenRepo.find.mockResolvedValue({ userId: USER_ID });
    userRepo.findById.mockResolvedValue(makeUser());
    passwordHashing.verify.mockResolvedValue(true);
    tokenRepo.consumeAndVerify.mockResolvedValue(null);

    await expect(useCase.execute({ token: 'raw', password: 'pw' })).rejects.toThrow(
      EmailVerificationExpiredError,
    );
  });
});
