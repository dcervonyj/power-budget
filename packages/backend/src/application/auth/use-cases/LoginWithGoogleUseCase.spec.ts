import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId } from '@power-budget/core';
import type {
  AuthMethodRepository,
  GoogleIdentity,
  GoogleIdentityVerifier,
  GoogleNonceStore,
  UserRegistrationRepository,
  UserRepository,
} from '../../../domain/auth/ports.js';
import type { LoginPolicy } from '../services/LoginPolicy.js';
import { LoginWithGoogleUseCase } from './LoginWithGoogleUseCase.js';
import {
  GoogleAccountLinkUnverifiedError,
  GoogleChallengeExpiredError,
  GoogleSigninNotConfiguredError,
  InvalidCredentialsError,
  TotpRequiredError,
} from '../../../domain/auth/errors.js';
import type { User } from '../../../domain/auth/entities.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const CLIENT_ID = '123-abc.apps.googleusercontent.com';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    email: 'alice@example.com',
    displayName: 'alice',
    localePreference: null,
    defaultLocale: 'en',
    passwordHash: null,
    emailVerifiedAt: new Date(),
    sessionVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function identity(overrides: Partial<GoogleIdentity> = {}): GoogleIdentity {
  return {
    subject: 'google-sub-1',
    email: 'alice@example.com',
    emailVerified: true,
    hostedDomain: 'example.com',
    nonce: 'nonce-1',
    ...overrides,
  };
}

describe('LoginWithGoogleUseCase', () => {
  let verifier: ReturnType<typeof createMock<GoogleIdentityVerifier>>;
  let nonceStore: ReturnType<typeof createMock<GoogleNonceStore>>;
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let registrationRepo: ReturnType<typeof createMock<UserRegistrationRepository>>;
  let authMethodRepo: ReturnType<typeof createMock<AuthMethodRepository>>;
  let loginPolicy: ReturnType<typeof createMock<LoginPolicy>>;
  let useCase: LoginWithGoogleUseCase;

  beforeEach(() => {
    verifier = createMock<GoogleIdentityVerifier>();
    nonceStore = createMock<GoogleNonceStore>();
    userRepo = createMock<UserRepository>();
    registrationRepo = createMock<UserRegistrationRepository>();
    authMethodRepo = createMock<AuthMethodRepository>();
    loginPolicy = createMock<LoginPolicy>();
    verifier.verify.mockResolvedValue(identity());
    nonceStore.exists.mockResolvedValue(true);
    nonceStore.consume.mockResolvedValue(true);
    authMethodRepo.findUserIdByGoogleSubject.mockResolvedValue(null);
    // Stateful like the table: a link is visible to the next read.
    const linked: { subject: string | null } = { subject: null };
    authMethodRepo.findGoogleSubjectOfUser.mockImplementation(() =>
      Promise.resolve(linked.subject),
    );
    authMethodRepo.linkGoogle.mockImplementation((_userId, subject) => {
      linked.subject = subject;

      return Promise.resolve();
    });
    userRepo.findByEmail.mockResolvedValue(null);
    userRepo.findById.mockResolvedValue(makeUser());
    loginPolicy.assertSecondFactor.mockResolvedValue(undefined);
    loginPolicy.issueSession.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      userId: USER_ID,
    });
    useCase = build(CLIENT_ID);
  });

  function build(clientId: string | null): LoginWithGoogleUseCase {
    return new LoginWithGoogleUseCase(
      clientId,
      verifier,
      nonceStore,
      userRepo,
      registrationRepo,
      authMethodRepo,
      loginPolicy,
    );
  }

  it('is switched off without a client id and verifies nothing', async () => {
    await expect(build(null).execute({ idToken: 't' })).rejects.toThrow(
      GoogleSigninNotConfiguredError,
    );
    expect(verifier.verify).not.toHaveBeenCalled();
  });

  it('signs in a user already linked to the Google subject', async () => {
    authMethodRepo.findUserIdByGoogleSubject.mockResolvedValue(USER_ID);
    userRepo.findById.mockResolvedValue(makeUser());

    const result = await useCase.execute({ idToken: 't' });

    expect(result.accessToken).toBe('access-token');
    expect(userRepo.findByEmail).not.toHaveBeenCalled();
    expect(nonceStore.consume).toHaveBeenCalledWith('nonce-1');
  });

  it('links an existing user with a verified email by that email', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await useCase.execute({ idToken: 't' });

    expect(authMethodRepo.linkGoogle).toHaveBeenCalledWith(USER_ID, 'google-sub-1');
    expect(registrationRepo.register).not.toHaveBeenCalled();
  });

  it('links a password-less user whose email was never verified', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser({ emailVerifiedAt: null }));

    await useCase.execute({ idToken: 't' });

    expect(authMethodRepo.linkGoogle).toHaveBeenCalledWith(USER_ID, 'google-sub-1');
  });

  it('takes over an unverified password account once Google proves the address (pre-hijack)', async () => {
    userRepo.findByEmail.mockResolvedValue(
      makeUser({ emailVerifiedAt: null, passwordHash: 'argon2-hash' }),
    );
    userRepo.findById.mockResolvedValue(makeUser({ sessionVersion: 1 }));

    await useCase.execute({ idToken: 't' });

    expect(userRepo.claimUnverifiedAccount).toHaveBeenCalledWith(USER_ID, expect.any(Date), {
      id: expect.any(String),
      name: "alice's household",
      baseCurrency: 'PLN',
    });
    expect(authMethodRepo.linkGoogle).toHaveBeenCalledWith(USER_ID, 'google-sub-1');
    // The claim bumped the session version; the session is issued under the new one, so every
    // token the registrant holds (older version) is dead.
    expect(loginPolicy.issueSession).toHaveBeenCalledWith(USER_ID, 1);
  });

  it('does not wipe an already verified account', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await useCase.execute({ idToken: 't' });

    expect(userRepo.claimUnverifiedAccount).not.toHaveBeenCalled();
  });

  it('refuses an account already linked to a different Google subject', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());
    authMethodRepo.findGoogleSubjectOfUser.mockResolvedValue('another-sub');

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(InvalidCredentialsError);
    expect(authMethodRepo.linkGoogle).not.toHaveBeenCalled();
  });

  it('refuses to link by an email Google is not authoritative for (no gmail.com, no hd)', async () => {
    verifier.verify.mockResolvedValue(identity({ hostedDomain: null }));
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(
      GoogleAccountLinkUnverifiedError,
    );
    expect(authMethodRepo.linkGoogle).not.toHaveBeenCalled();
  });

  it('refuses to link when the hd claim is another domain than the email', async () => {
    verifier.verify.mockResolvedValue(identity({ hostedDomain: 'other.org' }));
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(
      GoogleAccountLinkUnverifiedError,
    );
  });

  it('links a gmail.com address without an hd claim', async () => {
    verifier.verify.mockResolvedValue(identity({ email: 'alice@gmail.com', hostedDomain: null }));
    userRepo.findByEmail.mockResolvedValue(makeUser({ email: 'alice@gmail.com' }));

    await useCase.execute({ idToken: 't' });

    expect(authMethodRepo.linkGoogle).toHaveBeenCalledWith(USER_ID, 'google-sub-1');
  });

  it('fails when a concurrent link left another Google subject on the user', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());
    authMethodRepo.findGoogleSubjectOfUser
      .mockResolvedValueOnce(null)
      .mockResolvedValue('winner-sub');

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(InvalidCredentialsError);
    expect(loginPolicy.issueSession).not.toHaveBeenCalled();
  });

  it('creates a verified user, household and Google link for a new email', async () => {
    userRepo.findById.mockResolvedValue(makeUser());

    await useCase.execute({ idToken: 't' });

    expect(registrationRepo.register).toHaveBeenCalledOnce();
    const registration = registrationRepo.register.mock.calls[0]?.[0];
    expect(registration?.googleSubject).toBe('google-sub-1');
    expect(registration?.user.email).toBe('alice@example.com');
    expect(registration?.user.passwordHash).toBeNull();
    expect(registration?.user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(registration?.household?.baseCurrency).toBe('PLN');
  });

  it('applies the shared login policy: TOTP required means no session and the nonce survives', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());
    loginPolicy.assertSecondFactor.mockRejectedValue(new TotpRequiredError());

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(TotpRequiredError);
    expect(loginPolicy.issueSession).not.toHaveBeenCalled();
    expect(nonceStore.consume).not.toHaveBeenCalled();
  });

  it('passes the TOTP code to the login policy', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());

    await useCase.execute({ idToken: 't', totp: '123456' });

    expect(loginPolicy.assertSecondFactor).toHaveBeenCalledWith(USER_ID, '123456');
  });

  it('rejects an identity whose email Google did not verify, creating nothing', async () => {
    verifier.verify.mockResolvedValue(identity({ emailVerified: false }));

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(InvalidCredentialsError);
    expect(userRepo.findByEmail).not.toHaveBeenCalled();
    expect(registrationRepo.register).not.toHaveBeenCalled();
  });

  it('rejects an empty email or subject', async () => {
    verifier.verify.mockResolvedValue(identity({ email: '' }));
    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(InvalidCredentialsError);

    verifier.verify.mockResolvedValue(identity({ subject: '' }));
    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(InvalidCredentialsError);
  });

  it('rejects a token without a nonce', async () => {
    verifier.verify.mockResolvedValue(identity({ nonce: null }));

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(InvalidCredentialsError);
    expect(registrationRepo.register).not.toHaveBeenCalled();
  });

  it('answers a distinct expired-challenge error for a nonce this API never issued or already spent', async () => {
    nonceStore.exists.mockResolvedValue(false);

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(GoogleChallengeExpiredError);
    expect(registrationRepo.register).not.toHaveBeenCalled();
  });

  it('rejects when a concurrent request spent the nonce first', async () => {
    userRepo.findByEmail.mockResolvedValue(makeUser());
    nonceStore.consume.mockResolvedValue(false);

    await expect(useCase.execute({ idToken: 't' })).rejects.toThrow(GoogleChallengeExpiredError);
    expect(loginPolicy.issueSession).not.toHaveBeenCalled();
  });

  it('passes a verifier failure through without touching users', async () => {
    verifier.verify.mockRejectedValue(new InvalidCredentialsError());

    await expect(useCase.execute({ idToken: 'bad' })).rejects.toThrow(InvalidCredentialsError);
    expect(userRepo.findByEmail).not.toHaveBeenCalled();
  });
});
