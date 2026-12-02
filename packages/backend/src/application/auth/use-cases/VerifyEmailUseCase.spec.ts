import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId } from '@power-budget/core';
import type {
  EmailVerificationTokenRepository,
  UserRepository,
} from '../../../domain/auth/ports.js';
import { EmailVerificationExpiredError } from '../../../domain/auth/errors.js';
import { hashVerificationToken } from '../services/EmailVerificationMailer.js';
import { VerifyEmailUseCase } from './VerifyEmailUseCase.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');

describe('VerifyEmailUseCase', () => {
  let tokenRepo: ReturnType<typeof createMock<EmailVerificationTokenRepository>>;
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let useCase: VerifyEmailUseCase;

  beforeEach(() => {
    tokenRepo = createMock<EmailVerificationTokenRepository>();
    userRepo = createMock<UserRepository>();
    useCase = new VerifyEmailUseCase(tokenRepo, userRepo);
  });

  it('spends the hashed token and marks the user verified', async () => {
    tokenRepo.consume.mockResolvedValue({ userId: USER_ID });

    await useCase.execute({ token: 'raw-token' });

    expect(tokenRepo.consume).toHaveBeenCalledWith(hashVerificationToken('raw-token'));
    expect(userRepo.markEmailVerified).toHaveBeenCalledWith(USER_ID, expect.any(Date));
  });

  it('rejects an unknown, used or expired token and verifies nobody', async () => {
    tokenRepo.consume.mockResolvedValue(null);

    await expect(useCase.execute({ token: 'used' })).rejects.toThrow(EmailVerificationExpiredError);
    expect(userRepo.markEmailVerified).not.toHaveBeenCalled();
  });
});
