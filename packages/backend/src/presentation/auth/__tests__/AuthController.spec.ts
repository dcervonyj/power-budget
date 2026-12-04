import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import type { ExecutionContext } from '@nestjs/common';
import type { HttpArgumentsHost } from '@nestjs/common/interfaces';
import { UnauthorizedException } from '@nestjs/common';
import { parseAppConfig } from '../../../config/AppConfig.js';
import * as jwt from 'jsonwebtoken';
import { UserId, HouseholdId } from '@power-budget/core';
import type {
  HouseholdRepository,
  UserRepository,
  JwtAccessTokenIssuer,
  RefreshTokenStore,
} from '../../../domain/auth/ports.js';
import { AuthController } from '../AuthController.js';
import { JwtAuthGuard } from '../guards/JwtAuthGuard.js';
import type { SessionVersionReader } from '../../../infrastructure/auth/session-version.js';
import type { RegisterUserUseCase } from '../../../application/auth/use-cases/RegisterUserUseCase.js';
import { RefreshTokenUseCase } from '../../../application/auth/use-cases/RefreshTokenUseCase.js';
import type { GetTotpStatusUseCase } from '../../../application/auth/use-cases/GetTotpStatusUseCase.js';
import type { Household, User } from '../../../domain/auth/entities.js';

const TEST_USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const TEST_HOUSEHOLD_ID = HouseholdId.of('01900000-0000-7000-8000-000000000002');
const TEST_SECRET = 'unit-test-jwt-secret-with-at-least-32-bytes';

function makeHousehold(overrides: Partial<Household> = {}): Household {
  return {
    id: TEST_HOUSEHOLD_ID,
    name: "alice's household",
    baseCurrency: 'PLN',
    createdAt: new Date(),
    ...overrides,
  };
}

describe('AuthController — register', () => {
  let registerUseCase: ReturnType<typeof createMock<RegisterUserUseCase>>;
  let controller: AuthController;

  beforeEach(() => {
    registerUseCase = createMock<RegisterUserUseCase>();

    // Build controller with all other use cases as mocks
    controller = new AuthController(
      registerUseCase,
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
    );
  });

  it('calls RegisterUserUseCase with correct args and returns a verification-required result without tokens', async () => {
    registerUseCase.execute.mockResolvedValue({ userId: TEST_USER_ID });

    const result = await controller.register({
      email: 'alice@example.com',
      password: 'password123',
      locale: 'pl',
    });

    expect(result).toEqual({ userId: TEST_USER_ID, status: 'verification_required' });
    expect(registerUseCase.execute).toHaveBeenCalledWith({
      email: 'alice@example.com',
      password: 'password123',
      locale: 'pl',
    });
  });
});

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let sessionVersions: ReturnType<typeof createMock<SessionVersionReader>>;

  function makeContext(authHeader?: string): ExecutionContext {
    const request = {
      headers: { authorization: authHeader },
    };
    const ctx = createMock<ExecutionContext>();
    ctx.switchToHttp.mockReturnValue(
      createMock<HttpArgumentsHost>({ getRequest: vi.fn().mockReturnValue(request) }),
    );

    return ctx;
  }

  beforeEach(() => {
    const config = parseAppConfig(
      {
        NODE_ENV: 'production',
        JWT_SECRET: TEST_SECRET,
        KEK_BASE64: Buffer.alloc(32).toString('base64'),
      },
      'api',
    );
    sessionVersions = createMock<SessionVersionReader>();
    sessionVersions.current.mockResolvedValue(0);
    guard = new JwtAuthGuard(config, sessionVersions);
  });

  it('rejects a token forged with the old default secret', async () => {
    const forged = jwt.sign(
      { sub: TEST_USER_ID, householdId: TEST_HOUSEHOLD_ID },
      'dev-secret-change-me',
    );

    await expect(guard.canActivate(makeContext(`Bearer ${forged}`))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a token signed with another HMAC algorithm (HS256 is pinned)', async () => {
    const hs512 = jwt.sign({ sub: TEST_USER_ID, householdId: TEST_HOUSEHOLD_ID }, TEST_SECRET, {
      algorithm: 'HS512',
    });

    await expect(guard.canActivate(makeContext(`Bearer ${hs512}`))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when Authorization header is missing', async () => {
    const ctx = makeContext(undefined);

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when header does not start with Bearer', async () => {
    const ctx = makeContext('Basic abc123');

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException for an invalid token', async () => {
    const ctx = makeContext('Bearer invalid.token.here');

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('returns true and sets request.user for a valid token', async () => {
    const token = jwt.sign({ sub: TEST_USER_ID, householdId: TEST_HOUSEHOLD_ID }, TEST_SECRET, {
      expiresIn: '15m',
    });
    const request: Record<string, unknown> = {
      headers: { authorization: `Bearer ${token}` },
    };
    const ctx = createMock<ExecutionContext>();
    ctx.switchToHttp.mockReturnValue(
      createMock<HttpArgumentsHost>({ getRequest: vi.fn().mockReturnValue(request) }),
    );

    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    expect(request['user']).toEqual({ userId: TEST_USER_ID, householdId: TEST_HOUSEHOLD_ID });
  });

  function requestWith(token: string): ExecutionContext {
    return makeContext(`Bearer ${token}`);
  }

  it("accepts a token whose session version matches the user's", async () => {
    sessionVersions.current.mockResolvedValue(2);
    const token = jwt.sign({ sub: TEST_USER_ID, householdId: null, sv: 2 }, TEST_SECRET);

    await expect(guard.canActivate(requestWith(token))).resolves.toBe(true);
  });

  it('rejects an access token issued before the account was claimed (older version)', async () => {
    sessionVersions.current.mockResolvedValue(1);
    const token = jwt.sign({ sub: TEST_USER_ID, householdId: null, sv: 0 }, TEST_SECRET);

    await expect(guard.canActivate(requestWith(token))).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token without a version claim once the user moved past version 0', async () => {
    sessionVersions.current.mockResolvedValue(1);
    const token = jwt.sign({ sub: TEST_USER_ID, householdId: null }, TEST_SECRET);

    await expect(guard.canActivate(requestWith(token))).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a token of a user that no longer exists', async () => {
    sessionVersions.current.mockResolvedValue(null);
    const token = jwt.sign({ sub: TEST_USER_ID, householdId: null, sv: 0 }, TEST_SECRET);

    await expect(guard.canActivate(requestWith(token))).rejects.toThrow(UnauthorizedException);
  });
});

describe('RefreshTokenUseCase wiring — AuthController', () => {
  let userRepo: ReturnType<typeof createMock<UserRepository>>;
  let householdRepo: ReturnType<typeof createMock<HouseholdRepository>>;
  let jwtIssuer: ReturnType<typeof createMock<JwtAccessTokenIssuer>>;
  let refreshTokenStore: ReturnType<typeof createMock<RefreshTokenStore>>;
  let refreshUseCase: RefreshTokenUseCase;
  let controller: AuthController;

  beforeEach(() => {
    userRepo = createMock<UserRepository>();
    userRepo.findById.mockResolvedValue(createMock<User>({ sessionVersion: 0 }));
    householdRepo = createMock<HouseholdRepository>();
    jwtIssuer = createMock<JwtAccessTokenIssuer>();
    refreshTokenStore = createMock<RefreshTokenStore>();

    refreshUseCase = new RefreshTokenUseCase(userRepo, householdRepo, jwtIssuer, refreshTokenStore);

    controller = new AuthController(
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      refreshUseCase,
      createMock(),
      createMock(),
      createMock(),
    );
  });

  it('calls RefreshTokenUseCase and returns new tokens', async () => {
    householdRepo.findByUserId.mockResolvedValue(makeHousehold());
    jwtIssuer.issue.mockReturnValue('new-access-token');
    refreshTokenStore.rotate.mockResolvedValue({
      userId: TEST_USER_ID,
      sessionVersion: 0,
      newToken: 'new-refresh-token',
    });

    const result = await controller.refreshTokenEndpoint({ refreshToken: 'old-refresh-token' });

    expect(result.accessToken).toBe('new-access-token');
    expect(result.refreshToken).toBe('new-refresh-token');
    expect(result.userId).toBe(TEST_USER_ID);
    expect(refreshTokenStore.rotate).toHaveBeenCalledWith('old-refresh-token');
  });
});

describe('AuthController — totp status', () => {
  it('returns the status the use case reports for the signed-in user', async () => {
    const status = createMock<GetTotpStatusUseCase>();
    status.execute.mockResolvedValue({ enabled: true });
    const controller = new AuthController(
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      status,
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
    );

    const result = await controller.totpStatusOf({
      userId: TEST_USER_ID,
      householdId: TEST_HOUSEHOLD_ID,
    });

    expect(result).toEqual({ enabled: true });
    expect(status.execute).toHaveBeenCalledWith({ userId: TEST_USER_ID });
  });
});
