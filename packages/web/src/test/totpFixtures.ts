/**
 * The 403 `POST /bank-connections` answers when the user has no 2FA, as BankController builds it
 * (`ForbiddenException({ code, redirectHint })`, pinned by BankController.totp.spec.ts in the
 * backend) wrapped the way the HTTP client rejects: `error.response.{status,data}`.
 */
export const REQUIRES_TOTP_ENROLLMENT_ERROR = {
  response: {
    status: 403,
    data: { code: 'requires_totp_enrollment', redirectHint: '/auth/totp/enroll' },
  },
};

/** `POST /auth/totp/enable` (TotpEnrollmentDto). */
export const TOTP_ENROLLMENT_RESPONSE = {
  status: 201,
  headers: {},
  data: { qrCodeUri: 'otpauth://totp/PowerBudget:a@b.test?secret=JBSWY3DP', secret: 'JBSWY3DP' },
};

/** `GET /auth/totp/status` (TotpStatusDto). */
export function totpStatusResponse(enabled: boolean): {
  status: number;
  headers: Record<string, never>;
  data: { enabled: boolean };
} {
  return { status: 200, headers: {}, data: { enabled } };
}
