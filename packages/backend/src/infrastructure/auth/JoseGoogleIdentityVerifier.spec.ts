import { beforeAll, describe, expect, it } from 'vitest';
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  type CryptoKey,
} from 'jose';
import { InvalidCredentialsError } from '../../domain/auth/errors.js';
import { JoseGoogleIdentityVerifier } from './JoseGoogleIdentityVerifier.js';

const CLIENT_ID = '123-abc.apps.googleusercontent.com';
const ISSUER = 'https://accounts.google.com';

describe('JoseGoogleIdentityVerifier', () => {
  let signing: CryptoKey;
  let stranger: CryptoKey;
  let verifier: JoseGoogleIdentityVerifier;

  beforeAll(async () => {
    const trusted = await generateKeyPair('RS256');
    const other = await generateKeyPair('RS256');
    signing = trusted.privateKey;
    stranger = other.privateKey;
    const jwk: JWK = {
      ...(await exportJWK(trusted.publicKey)),
      kid: 'k1',
      alg: 'RS256',
      use: 'sig',
    };
    verifier = new JoseGoogleIdentityVerifier(CLIENT_ID, createLocalJWKSet({ keys: [jwk] }));
  });

  function token(
    options: {
      readonly key?: CryptoKey;
      readonly kid?: string;
      readonly iss?: string;
      readonly aud?: string;
      readonly exp?: string | number;
      readonly claims?: Record<string, unknown>;
      readonly omitSub?: boolean;
    } = {},
  ): Promise<string> {
    const jwt = new SignJWT({
      email: 'Alice@Example.com',
      email_verified: true,
      nonce: 'n-1',
      ...options.claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: options.kid ?? 'k1' })
      .setIssuer(options.iss ?? ISSUER)
      .setAudience(options.aud ?? CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime(options.exp ?? '10m');
    if (options.omitSub !== true) {
      jwt.setSubject('sub-1');
    }

    return jwt.sign(options.key ?? signing);
  }

  it('accepts a genuine token and returns the lower-cased claims', async () => {
    await expect(verifier.verify(await token())).resolves.toEqual({
      subject: 'sub-1',
      email: 'alice@example.com',
      emailVerified: true,
      hostedDomain: null,
      nonce: 'n-1',
    });
  });

  it('accepts the bare accounts.google.com issuer', async () => {
    await expect(
      verifier.verify(await token({ iss: 'accounts.google.com' })),
    ).resolves.toMatchObject({
      subject: 'sub-1',
    });
  });

  it('rejects a token signed by another key', async () => {
    await expect(verifier.verify(await token({ key: stranger }))).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it('rejects an unknown key id', async () => {
    await expect(verifier.verify(await token({ kid: 'nope' }))).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it('rejects another audience', async () => {
    await expect(
      verifier.verify(await token({ aud: 'evil.apps.googleusercontent.com' })),
    ).rejects.toThrow(InvalidCredentialsError);
  });

  it('rejects another issuer', async () => {
    await expect(verifier.verify(await token({ iss: 'https://evil.example.com' }))).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it('rejects an expired token', async () => {
    const expired = Math.floor(Date.now() / 1000) - 3600;

    await expect(verifier.verify(await token({ exp: expired }))).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it('rejects a token without a subject', async () => {
    await expect(verifier.verify(await token({ omitSub: true }))).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it('rejects an unsigned (alg none) token', async () => {
    const header = Buffer.from('{"alg":"none"}').toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ iss: ISSUER, aud: CLIENT_ID, sub: 'x', iat: 1, exp: 9999999999 }),
    ).toString('base64url');

    await expect(verifier.verify(`${header}.${payload}.`)).rejects.toThrow(InvalidCredentialsError);
  });

  it('rejects garbage', async () => {
    await expect(verifier.verify('not-a-jwt')).rejects.toThrow(InvalidCredentialsError);
  });

  it('reports email_verified false as not verified', async () => {
    const result = await verifier.verify(await token({ claims: { email_verified: false } }));

    expect(result.emailVerified).toBe(false);
  });

  it('treats a string "true" or a missing email_verified as not verified', async () => {
    const asString = await verifier.verify(await token({ claims: { email_verified: 'true' } }));
    const missing = await verifier.verify(await token({ claims: { email_verified: undefined } }));

    expect(asString.emailVerified).toBe(false);
    expect(missing.emailVerified).toBe(false);
  });

  it('reports the Workspace domain from the hd claim, lower-cased', async () => {
    const result = await verifier.verify(await token({ claims: { hd: 'Example.com' } }));

    expect(result.hostedDomain).toBe('example.com');
  });

  it('returns a null nonce when the token has none', async () => {
    const result = await verifier.verify(await token({ claims: { nonce: undefined } }));

    expect(result.nonce).toBeNull();
  });
});
