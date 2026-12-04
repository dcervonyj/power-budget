import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from '../AuthController.js';
import { AUTH_THROTTLERS } from '../throttling.js';
import { createHttpTestApp, type HttpTestApp } from '../../../test/http/createHttpTestApp.js';
import { LoginWithGoogleUseCase } from '../../../application/auth/use-cases/LoginWithGoogleUseCase.js';
import { GoogleSigninChallengeUseCase } from '../../../application/auth/use-cases/GoogleSigninChallengeUseCase.js';
import type { GoogleNonceStore } from '../../../domain/auth/ports.js';
import { RegisterUserUseCase } from '../../../application/auth/use-cases/RegisterUserUseCase.js';
import { LoginWithPasswordUseCase } from '../../../application/auth/use-cases/LoginWithPasswordUseCase.js';
import { RequestMagicLinkUseCase } from '../../../application/auth/use-cases/RequestMagicLinkUseCase.js';
import { ConsumeMagicLinkUseCase } from '../../../application/auth/use-cases/ConsumeMagicLinkUseCase.js';
import { EnableTotpUseCase } from '../../../application/auth/use-cases/EnableTotpUseCase.js';
import { GetTotpStatusUseCase } from '../../../application/auth/use-cases/GetTotpStatusUseCase.js';
import { VerifyTotpUseCase } from '../../../application/auth/use-cases/VerifyTotpUseCase.js';
import { RefreshTokenUseCase } from '../../../application/auth/use-cases/RefreshTokenUseCase.js';
import { LogoutUseCase } from '../../../application/auth/use-cases/LogoutUseCase.js';
import { VerifyEmailUseCase } from '../../../application/auth/use-cases/VerifyEmailUseCase.js';
import { ResendEmailVerificationUseCase } from '../../../application/auth/use-cases/ResendEmailVerificationUseCase.js';
import { JwtAuthGuard } from '../guards/JwtAuthGuard.js';

const CLIENT_ID = '123-abc.apps.googleusercontent.com';

async function startApp(clientId: string | null): Promise<HttpTestApp> {
  const nonceStore = createMock<GoogleNonceStore>();
  nonceStore.issue.mockResolvedValue('server-nonce');
  const useCaseTokens = [
    RegisterUserUseCase,
    LoginWithPasswordUseCase,
    RequestMagicLinkUseCase,
    ConsumeMagicLinkUseCase,
    EnableTotpUseCase,
    GetTotpStatusUseCase,
    VerifyTotpUseCase,
    RefreshTokenUseCase,
    LogoutUseCase,
    VerifyEmailUseCase,
    ResendEmailVerificationUseCase,
  ];

  return createHttpTestApp({
    controllers: [AuthController],
    imports: [ThrottlerModule.forRoot({ throttlers: [...AUTH_THROTTLERS] })],
    providers: [
      ...useCaseTokens.map((token) => ({ provide: token, useValue: createMock() })),
      { provide: JwtAuthGuard, useValue: createMock() },
      {
        provide: GoogleSigninChallengeUseCase,
        useValue: new GoogleSigninChallengeUseCase(clientId, nonceStore),
      },
      {
        provide: LoginWithGoogleUseCase,
        useValue: new LoginWithGoogleUseCase(
          clientId,
          createMock(),
          nonceStore,
          createMock(),
          createMock(),
          createMock(),
          createMock(),
        ),
      },
    ],
  });
}

describe('Google sign-in routes (HTTP), not configured', () => {
  let app: HttpTestApp;

  beforeEach(async () => {
    app = await startApp(null);
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /auth/google/config reports it is off', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/google/config' });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ enabled: false, clientId: null });
  });

  it('POST /auth/google/nonce answers 404 google_signin_not_configured, not 500', async () => {
    const res = await app.inject({ method: 'POST', url: '/auth/google/nonce' });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'google_signin_not_configured' });
  });

  it('POST /auth/google answers 404 google_signin_not_configured and mints nothing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/google',
      payload: { idToken: 'anything' },
    });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'google_signin_not_configured' });
    expect(res.body).not.toContain('accessToken');
  });

  it('the removed redirect-flow routes stay gone', async () => {
    const start = await app.inject({ method: 'GET', url: '/auth/oauth/google/start' });
    const callback = await app.inject({
      method: 'GET',
      url: '/auth/oauth/google/callback?code=x&state=y',
    });

    expect(start.statusCode).toBe(404);
    expect(callback.statusCode).toBe(404);
  });
});

describe('Google sign-in routes (HTTP), configured', () => {
  let app: HttpTestApp;

  beforeEach(async () => {
    app = await startApp(CLIENT_ID);
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /auth/google/config returns the public client id', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/google/config' });

    expect(JSON.parse(res.body)).toEqual({ enabled: true, clientId: CLIENT_ID });
  });

  it('POST /auth/google/nonce returns the server nonce', async () => {
    const res = await app.inject({ method: 'POST', url: '/auth/google/nonce' });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ nonce: 'server-nonce' });
  });
});
