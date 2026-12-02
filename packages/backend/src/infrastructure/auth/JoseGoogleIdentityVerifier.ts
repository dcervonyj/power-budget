import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { GoogleIdentity, GoogleIdentityVerifier } from '../../domain/auth/ports.js';
import { InvalidCredentialsError } from '../../domain/auth/errors.js';

/** Nest token for the key resolver, so tests can swap in a local key set. */
export const GOOGLE_JWKS = Symbol('GOOGLE_JWKS');
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
/** Google documents both spellings of the issuer. */
export const GOOGLE_ISSUERS: readonly string[] = [
  'https://accounts.google.com',
  'accounts.google.com',
];

const CLOCK_TOLERANCE_SECONDS = 5;

/** The Google signing keys, fetched over HTTPS and cached by jose (honours Cache-Control). */
export function googleRemoteKeys(): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
}

/**
 * Verifies a Google ID token (CLN-001 / audit C2 lesson: never trust an unverified identity):
 * RS256 signature against Google's JWKS, `iss` is Google, `aud` is our OAuth client id, `exp`
 * and `iat` are present and the token is not expired. Every failure is an InvalidCredentialsError,
 * so a caller cannot tell which check failed.
 */
export class JoseGoogleIdentityVerifier implements GoogleIdentityVerifier {
  constructor(
    private readonly clientId: string,
    private readonly keys: JWTVerifyGetKey,
  ) {}

  async verify(idToken: string): Promise<GoogleIdentity> {
    try {
      const { payload } = await jwtVerify(idToken, this.keys, {
        algorithms: ['RS256'],
        issuer: [...GOOGLE_ISSUERS],
        audience: this.clientId,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['exp', 'iat', 'sub'],
      });

      return {
        subject: payload.sub ?? '',
        email: typeof payload['email'] === 'string' ? payload['email'].trim().toLowerCase() : '',
        // Strictly the boolean true: a string or a missing claim is not a verified email.
        emailVerified: payload['email_verified'] === true,
        hostedDomain: typeof payload['hd'] === 'string' ? payload['hd'].toLowerCase() : null,
        nonce: typeof payload['nonce'] === 'string' ? payload['nonce'] : null,
      };
    } catch {
      throw new InvalidCredentialsError();
    }
  }
}
