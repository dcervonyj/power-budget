import { describe, expect, it } from 'vitest';
import { InvalidAppConfigError, parseAppConfig, type AppEnv } from '../AppConfig.js';

const KEK = Buffer.alloc(32, 7).toString('base64');
const JWT = 'a-jwt-secret-that-is-longer-than-32-bytes-ok';
const VALID: AppEnv = { NODE_ENV: 'development', JWT_SECRET: JWT, KEK_BASE64: KEK };

function problemsOf(env: AppEnv, role: 'api' | 'worker'): string {
  try {
    parseAppConfig(env, role);
  } catch (error) {
    if (error instanceof InvalidAppConfigError) {
      return error.message;
    }
    throw error;
  }

  return '';
}

describe('parseAppConfig', () => {
  it('applies the previous defaults when only the required keys are set', () => {
    const config = parseAppConfig(VALID, 'api');

    expect(config).toMatchObject({
      nodeEnv: 'development',
      port: 3000,
      startWorker: false,
      swaggerEnabled: false,
      databaseUrl: 'postgresql://power_budget:power_budget@localhost:5432/power_budget',
      redisUrl: 'redis://localhost:6379',
      appBaseUrl: 'http://localhost:3000',
      wiseApiBaseUrl: 'https://api.wise.com',
      bankMockEnabled: true,
      auditRedactionThresholdMinor: 1000000n,
      jwtSecret: JWT,
      gocardlessSecretId: '',
      googleClientId: null,
      googleJwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      sentryDsn: null,
    });
  });

  it('turns the bank mock on by default in development and test only (CLN-092)', () => {
    const mock = (env: AppEnv) => parseAppConfig(env, 'api').bankMockEnabled;

    expect(mock({ ...VALID, NODE_ENV: 'test' })).toBe(true);
    expect(mock({ ...VALID, NODE_ENV: 'production' })).toBe(false);
    expect(mock({ ...VALID, NODE_ENV: 'staging' })).toBe(false);
  });

  it('lets BANK_MOCK_ENABLED override the default either way and rejects other values', () => {
    const prod = { ...VALID, NODE_ENV: 'production' };

    expect(parseAppConfig({ ...prod, BANK_MOCK_ENABLED: 'true' }, 'api').bankMockEnabled).toBe(
      true,
    );
    expect(parseAppConfig({ ...VALID, BANK_MOCK_ENABLED: 'false' }, 'api').bankMockEnabled).toBe(
      false,
    );
    expect(problemsOf({ ...prod, BANK_MOCK_ENABLED: 'yes' }, 'api')).toContain('BANK_MOCK_ENABLED');
  });

  it('reads explicit values', () => {
    const config = parseAppConfig(
      {
        ...VALID,
        PORT: '8080',
        START_WORKER: 'true',
        SWAGGER_ENABLED: 'true',
        REDIS_URL: 'redis://cache:6379',
        AUDIT_REDACTION_THRESHOLD_MINOR: '500',
        TRUST_PROXY: 'false',
      },
      'api',
    );

    expect(config).toMatchObject({
      port: 8080,
      startWorker: true,
      swaggerEnabled: true,
      redisUrl: 'redis://cache:6379',
      auditRedactionThresholdMinor: 500n,
      trustProxy: false,
    });
  });

  it('boots without the Enable Banking settings and reads them when present', () => {
    expect(parseAppConfig(VALID, 'api')).toMatchObject({
      enableBankingAppId: null,
      enableBankingPrivateKeyPath: null,
    });
    expect(
      parseAppConfig(
        { ...VALID, EB_APP_ID: ' app-1 ', EB_PRIVATE_KEY_PATH: '/etc/secrets/eb-private.pem' },
        'worker',
      ),
    ).toMatchObject({
      enableBankingAppId: 'app-1',
      enableBankingPrivateKeyPath: '/etc/secrets/eb-private.pem',
    });
  });

  it('reports a missing JWT_SECRET and KEK_BASE64 together', () => {
    const message = problemsOf({ NODE_ENV: 'production' }, 'api');

    expect(message).toContain('JWT_SECRET is not set');
    expect(message).toContain('KEK_BASE64 must be 32 random bytes');
  });

  it('requires JWT_SECRET for the worker too (its auth module issues tokens)', () => {
    expect(problemsOf({ KEK_BASE64: KEK }, 'worker')).toContain('JWT_SECRET is not set');
  });

  it('rejects a whitespace-only JWT_SECRET for api and worker', () => {
    const blank = { NODE_ENV: 'production', KEK_BASE64: KEK, JWT_SECRET: ' '.repeat(40) };

    expect(problemsOf(blank, 'api')).toContain('JWT_SECRET is not set');
    expect(problemsOf(blank, 'worker')).toContain('JWT_SECRET is not set');
  });

  it('applies the length rules to the trimmed secret', () => {
    const padded = `${'a'.repeat(10)}${' '.repeat(30)}`;

    expect(problemsOf({ ...VALID, NODE_ENV: 'production', JWT_SECRET: padded }, 'api')).toContain(
      'JWT_SECRET is shorter than 32 bytes',
    );
    expect(
      problemsOf({ ...VALID, NODE_ENV: 'production', JWT_SECRET: padded }, 'worker'),
    ).toContain('JWT_SECRET is shorter than 32 bytes');
    expect(parseAppConfig({ ...VALID, JWT_SECRET: `  ${JWT}  ` }, 'api').jwtSecret).toBe(
      `  ${JWT}  `,
    );
  });

  it('rejects a KEK with an invalid or misplaced character, even if 32 bytes still decode', () => {
    const corrupted = `${KEK.slice(0, 10)}!${KEK.slice(10)}`;
    const unpadded = KEK.replace(/=+$/, '');

    expect(problemsOf({ ...VALID, KEK_BASE64: corrupted }, 'api')).toContain('KEK_BASE64 must be');
    expect(problemsOf({ ...VALID, KEK_BASE64: unpadded }, 'api')).toContain('KEK_BASE64 must be');
    expect(problemsOf({ ...VALID, KEK_BASE64: KEK }, 'api')).toBe('');
  });

  it('uses secrets byte-for-byte while rejecting blank ones', () => {
    const padded = ` ${JWT} `;
    const config = parseAppConfig({ ...VALID, JWT_SECRET: padded, KEK_BASE64: ` ${KEK}\n` }, 'api');

    expect(config.jwtSecret).toBe(padded);
    expect(config.kekBase64).toBe(` ${KEK}\n`);
  });

  it('checks the URL scheme per service without echoing values', () => {
    const message = problemsOf(
      {
        ...VALID,
        DATABASE_URL: 'https://app:pw-secret@db.example.com/x',
        REDIS_URL: 'http://:redis-pw@cache',
        APP_BASE_URL: 'ftp://example.com',
      },
      'api',
    );

    expect(message).toContain('DATABASE_URL must use one of the schemes: postgres: postgresql:');
    expect(message).toContain('REDIS_URL must use one of the schemes: redis: rediss:');
    expect(message).toContain('APP_BASE_URL must use one of the schemes: http: https:');
    expect(message).not.toContain('pw-secret');
    expect(message).not.toContain('redis-pw');
    expect(
      problemsOf(
        { ...VALID, DATABASE_URL: 'postgres://u:p@h/db', REDIS_URL: 'rediss://h:6379' },
        'api',
      ),
    ).toBe('');
  });

  it('treats empty and blank values as unset: defaults for optional, errors for required', () => {
    const config = parseAppConfig({ ...VALID, DATABASE_URL: '', REDIS_URL: '   ' }, 'api');

    expect(config.databaseUrl).toBe(
      'postgresql://power_budget:power_budget@localhost:5432/power_budget',
    );
    expect(config.redisUrl).toBe('redis://localhost:6379');
    expect(problemsOf({ ...VALID, JWT_SECRET: '', KEK_BASE64: '  ' }, 'api')).toContain(
      'JWT_SECRET is not set',
    );
  });

  it('never echoes URL or secret values in errors', () => {
    const message = problemsOf(
      {
        ...VALID,
        DATABASE_URL: 'postgres://app:hunter2-secret@bad host/db',
        REDIS_URL: 'redis://:redis-secret@bad host',
        JWT_SECRET: 'jwt-secret-short',
        KEK_BASE64: 'kek-secret',
      },
      'api',
    );

    expect(message).toContain('DATABASE_URL must be a valid URL.');
    expect(message).toContain('REDIS_URL must be a valid URL.');
    for (const leaked of ['hunter2', 'redis-secret', 'jwt-secret-short', 'kek-secret']) {
      expect(message).not.toContain(leaked);
    }
  });

  it('requires RESEND_API_KEY for a deployed worker only', () => {
    const deployed = { KEK_BASE64: KEK, JWT_SECRET: JWT, NODE_ENV: 'production' };

    expect(problemsOf(deployed, 'worker')).toContain('RESEND_API_KEY is required');
    expect(problemsOf({ ...deployed, RESEND_API_KEY: 're_x' }, 'worker')).toBe('');
  });

  it('lists every invalid value', () => {
    const message = problemsOf(
      {
        ...VALID,
        PORT: 'abc',
        START_WORKER: 'yes',
        DATABASE_URL: 'not a url',
        AUDIT_REDACTION_THRESHOLD_MINOR: '-5',
        CORS_ORIGINS: '*',
        JWT_SECRET: 'short',
      },
      'api',
    );

    expect(message).toContain('PORT must be an integer');
    expect(message).toContain('START_WORKER must be "true" or "false", got "yes"');
    expect(message).toContain('DATABASE_URL must be a valid URL');
    expect(message).toContain('AUDIT_REDACTION_THRESHOLD_MINOR must be a non-negative integer');
    expect(message).toContain('CORS_ORIGINS entry "*"');
    expect(message).toContain('JWT_SECRET is shorter than 32 bytes');
  });

  it('rejects a KEK of the wrong length', () => {
    expect(problemsOf({ ...VALID, KEK_BASE64: 'AAAA' }, 'api')).toContain('KEK_BASE64 must be 32');
  });

  it('reads an optional Google client id and rejects a malformed one', () => {
    const id = '123-abc.apps.googleusercontent.com';

    expect(
      parseAppConfig({ ...VALID, GOOGLE_OAUTH_CLIENT_ID: ` ${id} ` }, 'api').googleClientId,
    ).toBe(id);
    expect(
      parseAppConfig({ ...VALID, GOOGLE_OAUTH_CLIENT_ID: '  ' }, 'api').googleClientId,
    ).toBeNull();
    expect(problemsOf({ ...VALID, GOOGLE_OAUTH_CLIENT_ID: 'not-a-client-id' }, 'api')).toContain(
      'GOOGLE_OAUTH_CLIENT_ID must look like',
    );
  });

  it('keeps Google as the key source by default, accepts another one outside production only', () => {
    const jwks = 'http://localhost:3902/jwks';

    expect(parseAppConfig(VALID, 'api').googleJwksUrl).toBe(
      'https://www.googleapis.com/oauth2/v3/certs',
    );
    expect(parseAppConfig({ ...VALID, GOOGLE_JWKS_URL: jwks }, 'api').googleJwksUrl).toBe(jwks);
    expect(
      problemsOf({ ...VALID, NODE_ENV: 'production', GOOGLE_JWKS_URL: jwks }, 'api'),
    ).toContain('GOOGLE_JWKS_URL must not be set in production');
    expect(problemsOf({ ...VALID, GOOGLE_JWKS_URL: 'ftp://x/jwks' }, 'api')).toContain(
      'GOOGLE_JWKS_URL must use one of the schemes',
    );
  });

  describe('observability (OPS-001)', () => {
    it('logs at info and keeps the metrics endpoint off by default', () => {
      const config = parseAppConfig(VALID, 'api');

      expect(config.logLevel).toBe('info');
      expect(config.metricsToken).toBeNull();
    });

    it('reads LOG_LEVEL and METRICS_TOKEN', () => {
      const token = 'm'.repeat(32);

      const config = parseAppConfig({ ...VALID, LOG_LEVEL: 'debug', METRICS_TOKEN: token }, 'api');

      expect(config.logLevel).toBe('debug');
      expect(config.metricsToken).toBe(token);
    });

    it('rejects an unknown LOG_LEVEL', () => {
      expect(problemsOf({ ...VALID, LOG_LEVEL: 'verbose' }, 'api')).toContain(
        'LOG_LEVEL must be one of: fatal error warn info debug trace silent, got "verbose".',
      );
    });

    it('rejects a short METRICS_TOKEN without echoing it', () => {
      const problems = problemsOf({ ...VALID, METRICS_TOKEN: 'short-token-value' }, 'api');

      expect(problems).toContain('METRICS_TOKEN must be at least 32 characters');
      expect(problems).not.toContain('short-token-value');
    });
  });
});
