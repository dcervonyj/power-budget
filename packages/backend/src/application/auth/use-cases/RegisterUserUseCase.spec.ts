import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId, NotificationEventId } from '@power-budget/core';
import type {
  UserRepository,
  UserRegistrationRepository,
  PasswordHashing,
} from '../../../domain/auth/ports.js';
import { RegisterUserUseCase } from './RegisterUserUseCase.js';
import { EmailAlreadyRegisteredError } from '../../../domain/auth/errors.js';
import type { EmailVerificationMailer } from '../services/EmailVerificationMailer.js';
import type { NewUserRegistration, NewVerification, User } from '../../../domain/auth/entities.js';

const QUEUED = NotificationEventId.of('01900000-0000-7000-8000-0000000000aa');
const VERIFICATION: NewVerification = {
  tokenHash: 'hash',
  expiresAt: new Date('2026-12-03T00:00:00Z'),
  notification: { dedupeKey: 'k', payload: { link: 'l' } },
};
const TEST_USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: TEST_USER_ID,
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

describe('RegisterUserUseCase', () => {
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let registrationRepo: ReturnType<typeof createMock<UserRegistrationRepository>>;
  let passwordHashing: ReturnType<typeof createMock<PasswordHashing>>;
  let mailer: ReturnType<typeof createMock<EmailVerificationMailer>>;
  let useCase: RegisterUserUseCase;

  beforeEach(() => {
    userRepo = createMock<UserRepository>();
    registrationRepo = createMock<UserRegistrationRepository>();
    passwordHashing = createMock<PasswordHashing>();
    mailer = createMock<EmailVerificationMailer>();
    useCase = new RegisterUserUseCase(userRepo, registrationRepo, passwordHashing, mailer);
  });

  function registeredWith(): NewUserRegistration {
    const registration = registrationRepo.register.mock.calls[0]?.[0];
    if (registration === undefined) {
      throw new Error('register was not called');
    }

    return registration;
  }

  it('writes user, verification token and queued mail in one registration, with no household and no session', async () => {
    userRepo.findByEmail.mockResolvedValue(null);
    passwordHashing.hash.mockResolvedValue('hashed');
    registrationRepo.register.mockResolvedValue(QUEUED);
    mailer.prepare.mockReturnValue(VERIFICATION);

    const result = await useCase.execute({
      email: 'alice@example.com',
      password: 'password123',
      locale: 'pl',
    });

    expect(registrationRepo.register).toHaveBeenCalledOnce();
    const { user, household, verification } = registeredWith();
    expect(UserId.isValid(user.id)).toBe(true);
    expect(user).toEqual({
      id: user.id,
      email: 'alice@example.com',
      displayName: 'alice',
      defaultLocale: 'pl',
      passwordHash: 'hashed',
    });
    // The household waits for verification (AUTH-002).
    expect(household).toBeUndefined();
    expect(verification).toBe(VERIFICATION);
    expect(passwordHashing.hash).toHaveBeenCalledWith('password123');
    expect(mailer.prepare).toHaveBeenCalledWith(user.id);
    expect(mailer.dispatch).toHaveBeenCalledWith(QUEUED);
    expect(result).toEqual({ userId: user.id });
  });

  it('throws EmailAlreadyRegisteredError when email is taken, before hashing', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await expect(
      useCase.execute({ email: 'alice@example.com', password: 'password123' }),
    ).rejects.toThrow(EmailAlreadyRegisteredError);
    expect(passwordHashing.hash).not.toHaveBeenCalled();
    expect(registrationRepo.register).not.toHaveBeenCalled();
  });

  it('sends no verification email when the registration write fails', async () => {
    userRepo.findByEmail.mockResolvedValue(null);
    passwordHashing.hash.mockResolvedValue('hashed');
    registrationRepo.register.mockRejectedValue(new EmailAlreadyRegisteredError());

    await expect(
      useCase.execute({ email: 'alice@example.com', password: 'password123' }),
    ).rejects.toThrow(EmailAlreadyRegisteredError);
    expect(mailer.dispatch).not.toHaveBeenCalled();
  });
});
