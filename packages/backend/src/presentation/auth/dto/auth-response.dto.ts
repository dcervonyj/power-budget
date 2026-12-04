import { ApiProperty } from '@nestjs/swagger';
import type { UserId } from '@power-budget/core';

/** Tokens issued by register, login, magic-link consume and refresh. */
export class AuthTokensDto {
  @ApiProperty({ type: String })
  userId!: string;

  @ApiProperty({ type: String, description: 'Short-lived JWT access token' })
  accessToken!: string;

  @ApiProperty({ type: String, description: 'Opaque refresh token' })
  refreshToken!: string;
}

/** Register creates an unverified account: no session until the emailed link is followed. */
export class RegisterResultDto {
  @ApiProperty({ type: String })
  userId!: string;

  @ApiProperty({ type: String, enum: ['verification_required'] })
  status!: 'verification_required';
}

export class TotpEnrollmentDto {
  @ApiProperty({ type: String, description: 'otpauth:// URI to render as a QR code' })
  qrCodeUri!: string;

  @ApiProperty({ type: String, description: 'Base32 TOTP secret for manual entry' })
  secret!: string;
}

export class TotpStatusDto {
  @ApiProperty({
    type: Boolean,
    description: 'True once a TOTP enrolment was confirmed with a code',
  })
  enabled!: boolean;
}

export class GoogleSigninConfigDto {
  @ApiProperty({ type: Boolean, description: 'False until GOOGLE_OAUTH_CLIENT_ID is set' })
  enabled!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Public OAuth client id, or null' })
  clientId!: string | null;
}

export class GoogleNonceDto {
  @ApiProperty({ type: String, description: 'One-time nonce to pass to Google (valid 10 minutes)' })
  nonce!: string;
}

export function toAuthTokensDto(tokens: {
  readonly userId: UserId;
  readonly accessToken: string;
  readonly refreshToken: string;
}): AuthTokensDto {
  return {
    userId: tokens.userId,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
}

export function toRegisterResultDto(result: { readonly userId: UserId }): RegisterResultDto {
  return { userId: result.userId, status: 'verification_required' };
}

export function toTotpEnrollmentDto(enrollment: {
  readonly qrCodeUri: string;
  readonly secret: string;
}): TotpEnrollmentDto {
  return { qrCodeUri: enrollment.qrCodeUri, secret: enrollment.secret };
}
