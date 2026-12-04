import {
  Controller,
  Get,
  Inject,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiBody } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { JwtAuthGuard } from './guards/JwtAuthGuard.js';
import { CurrentUser, type AuthenticatedUser } from './decorators/CurrentUser.js';
import {
  RegisterDto,
  LoginDto,
  RequestMagicLinkDto,
  ConsumeMagicLinkDto,
  VerifyTotpDto,
  RefreshTokenDto,
  LogoutDto,
  GoogleLoginDto,
  VerifyEmailDto,
  ResendVerificationDto,
} from './dto/auth.dto.js';
import {
  AuthTokensDto,
  GoogleNonceDto,
  GoogleSigninConfigDto,
  RegisterResultDto,
  TotpEnrollmentDto,
  TotpStatusDto,
  toAuthTokensDto,
  toRegisterResultDto,
  toTotpEnrollmentDto,
} from './dto/auth-response.dto.js';
import { RegisterUserUseCase } from '../../application/auth/use-cases/RegisterUserUseCase.js';
import { LoginWithPasswordUseCase } from '../../application/auth/use-cases/LoginWithPasswordUseCase.js';
import { RequestMagicLinkUseCase } from '../../application/auth/use-cases/RequestMagicLinkUseCase.js';
import { ConsumeMagicLinkUseCase } from '../../application/auth/use-cases/ConsumeMagicLinkUseCase.js';
import { LoginWithGoogleUseCase } from '../../application/auth/use-cases/LoginWithGoogleUseCase.js';
import { GoogleSigninChallengeUseCase } from '../../application/auth/use-cases/GoogleSigninChallengeUseCase.js';
import { EnableTotpUseCase } from '../../application/auth/use-cases/EnableTotpUseCase.js';
import { GetTotpStatusUseCase } from '../../application/auth/use-cases/GetTotpStatusUseCase.js';
import { VerifyTotpUseCase } from '../../application/auth/use-cases/VerifyTotpUseCase.js';
import { RefreshTokenUseCase } from '../../application/auth/use-cases/RefreshTokenUseCase.js';
import { VerifyEmailUseCase } from '../../application/auth/use-cases/VerifyEmailUseCase.js';
import { ResendEmailVerificationUseCase } from '../../application/auth/use-cases/ResendEmailVerificationUseCase.js';
import { LogoutUseCase } from '../../application/auth/use-cases/LogoutUseCase.js';

// Google sign-in (REQ-001) replaces the routes CLN-001 removed (audit C2). It takes a Google
// ID token, verifies it against Google's keys and needs a one-time server nonce (see
// LoginWithGoogleUseCase). Without GOOGLE_OAUTH_CLIENT_ID it answers 404 google_signin_not_configured.
//
// ThrottlerGuard (per IP and per account, see throttling.ts) guards every
// endpoint that checks a credential (CLN-004 / audit H4), and registration (CLN-033).
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(RegisterUserUseCase) private readonly registerUser: RegisterUserUseCase,
    @Inject(LoginWithPasswordUseCase) private readonly loginWithPassword: LoginWithPasswordUseCase,
    @Inject(RequestMagicLinkUseCase) private readonly requestMagicLink: RequestMagicLinkUseCase,
    @Inject(ConsumeMagicLinkUseCase) private readonly consumeMagicLink: ConsumeMagicLinkUseCase,
    @Inject(LoginWithGoogleUseCase) private readonly loginWithGoogle: LoginWithGoogleUseCase,
    @Inject(GoogleSigninChallengeUseCase)
    private readonly googleChallenge: GoogleSigninChallengeUseCase,
    @Inject(EnableTotpUseCase) private readonly enableTotp: EnableTotpUseCase,
    @Inject(GetTotpStatusUseCase) private readonly totpStatus: GetTotpStatusUseCase,
    @Inject(VerifyTotpUseCase) private readonly verifyTotp: VerifyTotpUseCase,
    @Inject(RefreshTokenUseCase) private readonly refreshToken: RefreshTokenUseCase,
    @Inject(LogoutUseCase) private readonly logout: LogoutUseCase,
    @Inject(VerifyEmailUseCase) private readonly verifyEmail: VerifyEmailUseCase,
    @Inject(ResendEmailVerificationUseCase)
    private readonly resendVerification: ResendEmailVerificationUseCase,
  ) {}

  @Post('register')
  // Per IP: argon2 hashing and the 409 email probe must not be free (CLN-033).
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Register a new user (unverified until the emailed link is used)' })
  @ApiBody({ type: RegisterDto })
  @ApiResponse({
    status: 201,
    description: 'Account created, verification email queued; no session yet',
    type: RegisterResultDto,
  })
  @ApiResponse({ status: 409, description: 'Email already in use (code email_already_registered)' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async register(@Body() dto: RegisterDto): Promise<RegisterResultDto> {
    const result = await this.registerUser.execute({
      email: dto.email,
      password: dto.password,
      locale: dto.locale,
    });

    return toRegisterResultDto(result);
  }

  @Post('verify-email')
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Verify an email address with the token from the emailed link' })
  @ApiBody({ type: VerifyEmailDto })
  @ApiResponse({ status: 204, description: 'Email verified; the user can log in now' })
  @ApiResponse({
    status: 410,
    description: 'Token invalid, already used or expired (code email_verification_expired)',
  })
  @ApiResponse({
    status: 401,
    description: 'Wrong password; the token stays valid (code invalid_credentials)',
  })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async verifyEmailEndpoint(@Body() dto: VerifyEmailDto): Promise<void> {
    await this.verifyEmail.execute({ token: dto.token, password: dto.password });
  }

  @Post('verify-email/resend')
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Send the verification email again' })
  @ApiBody({ type: ResendVerificationDto })
  @ApiResponse({ status: 204, description: 'Sent if the account exists and is unverified' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async resendVerificationEndpoint(@Body() dto: ResendVerificationDto): Promise<void> {
    await this.resendVerification.execute({ email: dto.email });
  }

  @Post('login')
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Login with email and password' })
  @ApiBody({ type: LoginDto })
  @ApiResponse({ status: 201, description: 'Tokens issued', type: AuthTokensDto })
  @ApiResponse({ status: 401, description: 'Invalid credentials or TOTP code' })
  @ApiResponse({
    status: 403,
    description:
      'Email not verified (code email_not_verified), or TOTP is enabled: send `totp` (code requires_totp)',
  })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async login(@Body() dto: LoginDto): Promise<AuthTokensDto> {
    const result = await this.loginWithPassword.execute({
      email: dto.email,
      password: dto.password,
      totp: dto.totp,
    });

    return toAuthTokensDto(result);
  }

  @Post('magic-link/request')
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Request a magic-link login email' })
  @ApiBody({ type: RequestMagicLinkDto })
  @ApiResponse({ status: 204, description: 'Magic link sent (if account exists)' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async requestMagicLinkEndpoint(@Body() dto: RequestMagicLinkDto): Promise<void> {
    await this.requestMagicLink.execute({ email: dto.email });
  }

  @Post('magic-link/consume')
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Consume a magic-link token and get tokens' })
  @ApiBody({ type: ConsumeMagicLinkDto })
  @ApiResponse({ status: 201, description: 'Tokens issued', type: AuthTokensDto })
  @ApiResponse({ status: 401, description: 'Token invalid or expired, or invalid TOTP code' })
  @ApiResponse({
    status: 403,
    description: 'TOTP is enabled: resend the token with `totp` (code requires_totp)',
  })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async consumeMagicLinkEndpoint(@Body() dto: ConsumeMagicLinkDto): Promise<AuthTokensDto> {
    const result = await this.consumeMagicLink.execute({ token: dto.token, totp: dto.totp });

    return toAuthTokensDto(result);
  }

  @Get('google/config')
  @ApiOperation({ summary: 'Is Google sign-in configured, and its public client id' })
  @ApiResponse({ status: 200, description: 'Google sign-in settings', type: GoogleSigninConfigDto })
  googleConfig(): GoogleSigninConfigDto {
    return this.googleChallenge.config();
  }

  @Post('google/nonce')
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a one-time nonce to start a Google sign-in' })
  @ApiResponse({ status: 200, description: 'Nonce', type: GoogleNonceDto })
  @ApiResponse({
    status: 404,
    description: 'Google sign-in is off (code google_signin_not_configured)',
  })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async googleNonce(): Promise<GoogleNonceDto> {
    return { nonce: await this.googleChallenge.issueNonce() };
  }

  @Post('google')
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Sign in or sign up with a Google ID token' })
  @ApiBody({ type: GoogleLoginDto })
  @ApiResponse({ status: 201, description: 'Tokens issued', type: AuthTokensDto })
  @ApiResponse({ status: 401, description: 'Invalid Google token, nonce or TOTP code' })
  @ApiResponse({
    status: 403,
    description: 'TOTP is enabled: resend with `totp` (code requires_totp)',
  })
  @ApiResponse({
    status: 400,
    description: 'The nonce expired or was spent (code google_challenge_expired): renew and retry',
  })
  @ApiResponse({
    status: 404,
    description: 'Google sign-in is off (code google_signin_not_configured)',
  })
  @ApiResponse({
    status: 409,
    description:
      'Unverified password account with this email (code google_account_link_unverified)',
  })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async google(@Body() dto: GoogleLoginDto): Promise<AuthTokensDto> {
    const result = await this.loginWithGoogle.execute({ idToken: dto.idToken, totp: dto.totp });

    return toAuthTokensDto(result);
  }

  @Get('totp/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Whether TOTP 2FA is enabled for the current user' })
  @ApiResponse({ status: 200, description: 'TOTP status', type: TotpStatusDto })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async totpStatusOf(@CurrentUser() user: AuthenticatedUser): Promise<TotpStatusDto> {
    return this.totpStatus.execute({ userId: user.userId });
  }

  @Post('totp/enable')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Start TOTP enrolment for the current user',
    description:
      'First enrolment needs no step-up. Replacing an enabled TOTP needs a recent ' +
      'POST /auth/totp/verify. TOTP is enabled once the first code is verified. ' +
      'A replacement stays pending, and the current secret stays in force, until its ' +
      'first code is verified.',
  })
  @ApiResponse({
    status: 201,
    description: 'TOTP secret and QR code URI',
    type: TotpEnrollmentDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'TOTP already enabled and no recent step-up' })
  async totpEnable(@CurrentUser() user: AuthenticatedUser): Promise<TotpEnrollmentDto> {
    const result = await this.enableTotp.execute({ userId: user.userId });

    return toTotpEnrollmentDto(result);
  }

  @Post('totp/verify')
  // JwtAuthGuard first, so the account throttler can key on the user.
  @UseGuards(JwtAuthGuard, ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Verify a TOTP code',
    description:
      'Activates a pending enrolment (a code of a pending replacement swaps it in) ' +
      'and opens the 5-minute step-up window. A code is accepted only once.',
  })
  @ApiBody({ type: VerifyTotpDto })
  @ApiResponse({ status: 204, description: 'TOTP verified' })
  @ApiResponse({ status: 401, description: 'Unauthorized, or invalid or reused code' })
  @ApiResponse({ status: 403, description: 'No TOTP enrolment (code requires_totp_enrollment)' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async totpVerify(
    @Body() dto: VerifyTotpDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.verifyTotp.execute({ userId: user.userId, code: dto.code });
  }

  @Post('refresh')
  @ApiOperation({ summary: 'Rotate refresh token and get a new access token' })
  @ApiBody({ type: RefreshTokenDto })
  @ApiResponse({ status: 201, description: 'New tokens issued', type: AuthTokensDto })
  @ApiResponse({ status: 401, description: 'Refresh token invalid or expired' })
  async refreshTokenEndpoint(@Body() dto: RefreshTokenDto): Promise<AuthTokensDto> {
    const result = await this.refreshToken.execute({ refreshToken: dto.refreshToken });

    return toAuthTokensDto(result);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout and revoke refresh token' })
  @ApiBody({ type: LogoutDto })
  @ApiResponse({ status: 204, description: 'Logged out' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async logoutEndpoint(@Body() dto: LogoutDto): Promise<void> {
    await this.logout.execute({ refreshToken: dto.refreshToken });
  }
}
