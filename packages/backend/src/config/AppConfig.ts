import { resolveEmailConfig } from '../infrastructure/notifications/email-config.js';
import { parseCorsOrigins, resolveTrustProxy } from '../bootstrap/http-security.js';
import { resolveJwtSecret } from '../infrastructure/auth/jwt-secret.js';
import { LOG_LEVELS, type LogLevel } from '../infrastructure/observability/app-logger.js';

/**
 * One typed, validated view of the process environment, shared by the API and the
 * worker (CLN-065 / audit ARCH-10). Defaults mirror the values the modules used
 * before, so parsing changes no runtime behaviour; it only fails fast, with every
 * problem listed, when the environment is wrong.
 */
export type AppRole = 'api' | 'worker';

export interface AppConfig {
  /** Which process role parsed this config (the API never runs queue workers). */
  readonly role: AppRole;
  readonly nodeEnv: string;
  readonly port: number;
  readonly startWorker: boolean;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly jwtSecret: string;
  readonly kekBase64: string;
  readonly corsOrigins: string;
  readonly swaggerEnabled: boolean;
  readonly trustProxy: boolean | string;
  readonly appBaseUrl: string;
  readonly resendApiKey: string;
  readonly emailFrom: string;
  readonly resendWebhookSecret: string | null;
  readonly auditRedactionThresholdMinor: bigint;
  readonly wiseApiBaseUrl: string;
  /**
   * Registers the in-memory mock connector (fake consent URL, scripted accounts). From
   * `BANK_MOCK_ENABLED`; unset means on in development and test, off everywhere else.
   */
  readonly bankMockEnabled: boolean;
  /** @deprecated GoCardless is legacy; removed with BNK-008. */
  readonly gocardlessSecretId: string;
  /** @deprecated GoCardless is legacy; removed with BNK-008. */
  readonly gocardlessSecretKey: string;
  /** Enable Banking application id (`EB_APP_ID`, the JWT `kid`); null when unset. */
  readonly enableBankingAppId: string | null;
  /** Path of the Enable Banking private key (`EB_PRIVATE_KEY_PATH`); the file is read only by the client factory. */
  readonly enableBankingPrivateKeyPath: string | null;
  /** OAuth client id of the Google sign-in; null = Google sign-in is switched off. */
  readonly googleClientId: string | null;
  /**
   * Where Google's signing keys are fetched (`GOOGLE_JWKS_URL`). Google's own URL unless the e2e
   * stack points it at a key set it serves; production refuses an override.
   */
  readonly googleJwksUrl: string;
  readonly sentryDsn: string | null;
  readonly sentryRelease: string | null;
  /** Minimum level written to stdout (`LOG_LEVEL`, default `info`). */
  readonly logLevel: LogLevel;
  /** Operator token of `GET /internal/metrics` (`METRICS_TOKEN`); null = the endpoint answers 404. */
  readonly metricsToken: string | null;
}

export type AppEnv = Readonly<Record<string, string | undefined>>;

export const APP_CONFIG = Symbol('APP_CONFIG');

export class InvalidAppConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(
      `Invalid environment configuration (see .env.example):\n${problems.map(toBullet).join('\n')}`,
    );
    this.name = 'InvalidAppConfigError';
  }
}

const DEFAULT_DATABASE_URL = 'postgresql://power_budget:power_budget@localhost:5432/power_budget';
const DEFAULT_REDIS_URL = 'redis://localhost:6379';
const DEFAULT_APP_BASE_URL = 'http://localhost:3000';
const DEFAULT_WISE_API_BASE_URL = 'https://api.wise.com';
const DEFAULT_AUDIT_THRESHOLD = '1000000';
const POSTGRES_SCHEMES: readonly string[] = ['postgres:', 'postgresql:'];
const REDIS_SCHEMES: readonly string[] = ['redis:', 'rediss:'];
const HTTP_SCHEMES: readonly string[] = ['http:', 'https:'];
const KEK_BYTES = 32;
const MAX_PORT = 65535;

export function parseAppConfig(env: AppEnv, role: AppRole): AppConfig {
  const problems: string[] = [];
  const nodeEnv = text(env['NODE_ENV']) ?? 'development';
  // Every rule runs on the trimmed copy; the original value is what gets used.
  const jwtSecret = attempt(() => resolveSecret(env['JWT_SECRET'], nodeEnv), '', problems);
  const kekBase64 = secret(env['KEK_BASE64']) ?? '';
  if (!isValidKek(text(env['KEK_BASE64']))) {
    problems.push(
      `KEK_BASE64 must be ${KEK_BYTES} random bytes, base64-encoded (for example \`openssl rand -base64 32\`).`,
    );
  }
  const port = parsePort(env['PORT'], problems);
  const startWorker = parseBoolean('START_WORKER', env['START_WORKER'], problems);
  const swaggerEnabled = parseBoolean('SWAGGER_ENABLED', env['SWAGGER_ENABLED'], problems);
  const databaseUrl = parseUrl(
    'DATABASE_URL',
    env['DATABASE_URL'],
    DEFAULT_DATABASE_URL,
    POSTGRES_SCHEMES,
    problems,
  );
  const redisUrl = parseUrl(
    'REDIS_URL',
    env['REDIS_URL'],
    DEFAULT_REDIS_URL,
    REDIS_SCHEMES,
    problems,
  );
  const appBaseUrl = parseUrl(
    'APP_BASE_URL',
    env['APP_BASE_URL'],
    DEFAULT_APP_BASE_URL,
    HTTP_SCHEMES,
    problems,
  );
  const wiseApiBaseUrl = parseUrl(
    'WISE_API_BASE_URL',
    env['WISE_API_BASE_URL'],
    DEFAULT_WISE_API_BASE_URL,
    HTTP_SCHEMES,
    problems,
  );
  const bankMockEnabled = parseBankMockEnabled(env['BANK_MOCK_ENABLED'], nodeEnv, problems);
  const googleClientId = parseGoogleClientId(env['GOOGLE_OAUTH_CLIENT_ID'], problems);
  const googleJwksUrl = parseGoogleJwksUrl(env['GOOGLE_JWKS_URL'], nodeEnv, problems);
  const threshold = parseThreshold(env['AUDIT_REDACTION_THRESHOLD_MINOR'], problems);
  const logLevel = parseLogLevel(env['LOG_LEVEL'], problems);
  const metricsToken = parseMetricsToken(env['METRICS_TOKEN'], problems);
  attempt(() => parseCorsOrigins(env['CORS_ORIGINS']), null, problems);
  const email =
    role === 'worker'
      ? attempt(
          () =>
            resolveEmailConfig({
              RESEND_API_KEY: env['RESEND_API_KEY'],
              EMAIL_FROM: env['EMAIL_FROM'],
              NODE_ENV: nodeEnv,
            }),
          { resendApiKey: '', from: '' },
          problems,
        )
      : { resendApiKey: text(env['RESEND_API_KEY']) ?? '', from: text(env['EMAIL_FROM']) ?? '' };

  if (problems.length > 0) {
    throw new InvalidAppConfigError(problems);
  }

  return {
    role,
    nodeEnv,
    port,
    startWorker,
    databaseUrl,
    redisUrl,
    jwtSecret,
    kekBase64,
    corsOrigins: env['CORS_ORIGINS'] ?? '',
    swaggerEnabled,
    trustProxy: resolveTrustProxy(env['TRUST_PROXY']),
    appBaseUrl,
    resendApiKey: email.resendApiKey,
    emailFrom: email.from,
    resendWebhookSecret: secret(env['RESEND_WEBHOOK_SECRET']),
    auditRedactionThresholdMinor: threshold,
    wiseApiBaseUrl,
    bankMockEnabled,
    gocardlessSecretId: secret(env['GOCARDLESS_SECRET_ID']) ?? '',
    gocardlessSecretKey: secret(env['GOCARDLESS_SECRET_KEY']) ?? '',
    enableBankingAppId: text(env['EB_APP_ID']),
    enableBankingPrivateKeyPath: text(env['EB_PRIVATE_KEY_PATH']),
    googleClientId,
    googleJwksUrl,
    sentryDsn: text(env['SENTRY_DSN']),
    sentryRelease: text(env['SENTRY_RELEASE']),
    logLevel,
    metricsToken,
  };
}

function attempt<T, F>(run: () => T, fallback: F, problems: string[]): T | F {
  try {
    return run();
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));

    return fallback;
  }
}

function toBullet(problem: string): string {
  return `  - ${problem}`;
}

const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Buffer.from(.., 'base64') silently drops bad characters, so check the alphabet first. */
function isValidKek(trimmed: string | null): boolean {
  return (
    trimmed !== null &&
    STRICT_BASE64.test(trimmed) &&
    Buffer.from(trimmed, 'base64').length === KEK_BYTES
  );
}

function resolveSecret(raw: string | undefined, nodeEnv: string): string {
  const validated = resolveJwtSecret(text(raw) ?? undefined, nodeEnv);

  return secret(raw) ?? validated;
}

/** A secret is validated on its trimmed copy but used byte-for-byte as given. */
function secret(raw: string | undefined): string | null {
  return text(raw) === null ? null : (raw ?? null);
}

function text(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();

  return value === '' ? null : value;
}

function parseBoolean(name: string, raw: string | undefined, problems: string[]): boolean {
  const value = text(raw);
  if (value === null || value === 'false') {
    return false;
  }
  if (value === 'true') {
    return true;
  }
  problems.push(`${name} must be "true" or "false", got "${value}".`);

  return false;
}

const MOCK_BY_DEFAULT_ENVS: readonly string[] = ['development', 'test'];

function parseBankMockEnabled(
  raw: string | undefined,
  nodeEnv: string,
  problems: string[],
): boolean {
  if (text(raw) === null) {
    return MOCK_BY_DEFAULT_ENVS.includes(nodeEnv);
  }

  return parseBoolean('BANK_MOCK_ENABLED', raw, problems);
}

function parsePort(raw: string | undefined, problems: string[]): number {
  const value = text(raw);
  if (value === null) {
    return 3000;
  }
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > MAX_PORT) {
    problems.push(`PORT must be an integer between 1 and ${MAX_PORT}, got "${value}".`);

    return 3000;
  }

  return port;
}

function parseUrl(
  name: string,
  raw: string | undefined,
  fallback: string,
  schemes: readonly string[],
  problems: string[],
): string {
  const value = text(raw);
  if (value === null) {
    return fallback;
  }
  if (!URL.canParse(value)) {
    // Never echo the value: a DB/Redis URL can embed credentials.
    problems.push(`${name} must be a valid URL.`);

    return fallback;
  }
  if (!schemes.includes(new URL(value).protocol)) {
    problems.push(`${name} must use one of the schemes: ${schemes.join(' ')}.`);

    return fallback;
  }

  return value;
}

const DEFAULT_LOG_LEVEL: LogLevel = 'info';
const MIN_METRICS_TOKEN_LENGTH = 32;

function parseLogLevel(raw: string | undefined, problems: string[]): LogLevel {
  const value = text(raw);
  if (value === null) {
    return DEFAULT_LOG_LEVEL;
  }
  for (const level of LOG_LEVELS) {
    if (level === value) {
      return level;
    }
  }
  problems.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(' ')}, got "${value}".`);

  return DEFAULT_LOG_LEVEL;
}

/** Never echoes the value. A short token would make the metrics endpoint guessable. */
function parseMetricsToken(raw: string | undefined, problems: string[]): string | null {
  const value = text(raw);
  if (value !== null && value.length < MIN_METRICS_TOKEN_LENGTH) {
    problems.push(
      `METRICS_TOKEN must be at least ${MIN_METRICS_TOKEN_LENGTH} characters (for example \`openssl rand -hex 32\`); leave it empty to switch the metrics endpoint off.`,
    );
  }

  return value;
}

function parseThreshold(raw: string | undefined, problems: string[]): bigint {
  const value = text(raw) ?? DEFAULT_AUDIT_THRESHOLD;
  if (!/^\d+$/.test(value)) {
    problems.push(
      `AUDIT_REDACTION_THRESHOLD_MINOR must be a non-negative integer, got "${value}".`,
    );

    return BigInt(DEFAULT_AUDIT_THRESHOLD);
  }

  return BigInt(value);
}

export const DEFAULT_GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

/** Optional. Another key set is for tests only: in production the id tokens' trust anchor stays Google. */
function parseGoogleJwksUrl(raw: string | undefined, nodeEnv: string, problems: string[]): string {
  if (text(raw) === null) {
    return DEFAULT_GOOGLE_JWKS_URL;
  }
  if (nodeEnv === 'production') {
    problems.push('GOOGLE_JWKS_URL must not be set in production.');

    return DEFAULT_GOOGLE_JWKS_URL;
  }

  return parseUrl('GOOGLE_JWKS_URL', raw, DEFAULT_GOOGLE_JWKS_URL, HTTP_SCHEMES, problems);
}

const GOOGLE_CLIENT_ID = /^[\w-]+\.apps\.googleusercontent\.com$/;

/** Optional. A set but malformed id is a typo that would silently break every sign-in. */
function parseGoogleClientId(raw: string | undefined, problems: string[]): string | null {
  const value = text(raw);
  if (value === null) {
    return null;
  }
  if (!GOOGLE_CLIENT_ID.test(value)) {
    problems.push(
      'GOOGLE_OAUTH_CLIENT_ID must look like <number>-<id>.apps.googleusercontent.com (unset it to switch Google sign-in off).',
    );

    return null;
  }

  return value;
}
