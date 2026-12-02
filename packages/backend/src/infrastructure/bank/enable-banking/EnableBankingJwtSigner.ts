import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';

const ISSUER = 'enablebanking.com';
const AUDIENCE = 'api.enablebanking.com';
/** Enable Banking accepts up to 24 h; the plan caps a token at 1 h. */
const TOKEN_TTL_SECONDS = 3600;
/** A cached token is replaced this long before it expires. */
const REFRESH_MARGIN_SECONDS = 300;

export type EnableBankingClock = () => Date;

interface CachedToken {
  readonly value: string;
  readonly refreshAtSeconds: number;
}

/**
 * Signs the RS256 JWT that authenticates every Enable Banking API call. The header `kid` is
 * the application id; the token is cached until shortly before it expires. The PEM never
 * leaves this object: it is parsed once and no method returns or logs it.
 */
export class EnableBankingJwtSigner {
  private readonly key: KeyObject;
  private cached: CachedToken | null = null;

  constructor(
    private readonly appId: string,
    privateKeyPem: string,
    private readonly clock: EnableBankingClock = () => new Date(),
  ) {
    this.key = createPrivateKey(privateKeyPem);
  }

  /** A valid token: the cached one while it has more than five minutes left, else a fresh one. */
  token(): string {
    const nowSeconds = Math.floor(this.clock().getTime() / 1000);
    if (this.cached !== null && nowSeconds < this.cached.refreshAtSeconds) {
      return this.cached.value;
    }
    const value = this.sign(nowSeconds);
    this.cached = {
      value,
      refreshAtSeconds: nowSeconds + TOKEN_TTL_SECONDS - REFRESH_MARGIN_SECONDS,
    };

    return value;
  }

  private sign(issuedAtSeconds: number): string {
    const header = { typ: 'JWT', alg: 'RS256', kid: this.appId };
    const payload = {
      iss: ISSUER,
      aud: AUDIENCE,
      iat: issuedAtSeconds,
      exp: issuedAtSeconds + TOKEN_TTL_SECONDS,
    };
    const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
    const signature = createSign('RSA-SHA256').update(signingInput).sign(this.key);

    return `${signingInput}.${base64Url(signature)}`;
  }
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}
