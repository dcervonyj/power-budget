import {
  LOGGABLE_ERROR_CODES,
  LOGGABLE_ERROR_TYPES,
} from '../../domain/observability/error-types.js';
import {
  checkCode,
  LOG_CHECK_CODES,
  LOG_REASON_CODES,
  OTHER_CODE,
  reasonCode,
} from '../../domain/observability/log-reasons.js';
import { LOG_EVENTS } from '../../domain/observability/log-events.js';
import {
  QUEUE_BANK_SYNC,
  QUEUE_DLQ,
  QUEUE_ECB_FX,
  QUEUE_HOUSEHOLD_EXPORT,
  QUEUE_NOTIFICATION_DISPATCH,
  QUEUE_PERIOD_CLOSE,
} from '../queue/queue.constants.js';
import { errorFrames } from './error-frames.js';
/**
 * The only structured fields a log line may carry (OPS-001), each with the validator of its
 * VALUE: an id is a UUID, a date an ISO date, a count a non-negative integer, a status, method,
 * queue, trigger, provider, outcome, reason and check a closed set. A value that fails is logged
 * as `invalid`, never as is, so no free text (a name, a description) can ride in a valid field.
 * A new field is a deliberate entry here. No user data: no email, name, IBAN, amount, token or
 * transaction description.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTEXT = /^[A-Z][\w$]{0,63}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const ROUTE = /^(?:unmatched|(?:EB [A-Z]+ )?\/[\w/:.*{}-]{0,200})$/;
const JOB_ID = /^(?:\d{1,20}|[0-9a-f-]{36})$/i;
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const QUEUES = new Set([
  QUEUE_BANK_SYNC,
  QUEUE_NOTIFICATION_DISPATCH,
  QUEUE_PERIOD_CLOSE,
  QUEUE_ECB_FX,
  QUEUE_HOUSEHOLD_EXPORT,
  QUEUE_DLQ,
  'unknown',
]);
const TRIGGERS = new Set(['scheduled', 'manual', 'attended']);
const PROVIDERS = new Set(['enable_banking', 'wise', 'mock']);
const OUTCOMES = new Set(['sent', 'dropped', 'failed', 'skipped', 'ok']);
const INVALID = 'invalid';

type Validator = (value: unknown) => boolean;

function matches(pattern: RegExp): Validator {
  return (value) => typeof value === 'string' && pattern.test(value);
}

function oneOf(allowed: ReadonlySet<string>): Validator {
  return (value) => typeof value === 'string' && allowed.has(value);
}

function integerIn(min: number, max: number): Validator {
  return (value) => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
}

const COUNT = integerIn(0, Number.MAX_SAFE_INTEGER);

function isDuration(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

const FIELD_VALIDATORS: Readonly<Record<string, Validator>> = {
  event: oneOf(LOG_EVENTS),
  context: matches(CONTEXT),
  reqId: matches(UUID),
  method: oneOf(HTTP_METHODS),
  route: matches(ROUTE),
  statusCode: integerIn(100, 599),
  durationMs: isDuration,
  port: integerIn(0, 65535),
  queue: oneOf(QUEUES),
  jobId: matches(JOB_ID),
  attempt: COUNT,
  outboxId: matches(UUID),
  connectionId: matches(UUID),
  householdId: matches(UUID),
  accountId: matches(UUID),
  transactionId: matches(UUID),
  planId: matches(UUID),
  userId: matches(UUID),
  exportId: matches(UUID),
  provider: oneOf(PROVIDERS),
  outcome: oneOf(OUTCOMES),
  reason: oneOf(new Set([...LOG_REASON_CODES, OTHER_CODE])),
  check: oneOf(new Set([...LOG_CHECK_CODES, OTHER_CODE])),
  lastSuccessAt: matches(ISO_DATE_TIME),
  slot: matches(ISO_DATE_TIME),
  date: matches(ISO_DATE),
  windowHours: COUNT,
  count: COUNT,
  rowIndex: COUNT,
  purged: COUNT,
  failed: COUNT,
  saved: COUNT,
  rejected: COUNT,
  trigger: oneOf(TRIGGERS),
  errType: oneOf(LOGGABLE_ERROR_TYPES),
  errCode: oneOf(LOGGABLE_ERROR_CODES),
};

export const ALLOWED_LOG_FIELDS: ReadonlySet<string> = new Set(Object.keys(FIELD_VALIDATORS));

const MAX_STRING_LENGTH = 1000;

type LogValue = string | number | boolean | null;

interface Scrub {
  readonly pattern: RegExp;
  readonly replacement: string;
}

/** Order matters: a JWT is replaced before the generic `Bearer` and `key=value` rules see it. */
const SCRUBS: readonly Scrub[] = [
  { pattern: /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, replacement: '[jwt]' },
  { pattern: /\bBearer\s+[\w.~+/=-]+/gi, replacement: 'Bearer [token]' },
  { pattern: /\/\/[^/\s:@]+:[^/\s@]+@/g, replacement: '//[credentials]@' },
  {
    pattern:
      /\b(token|code|secret|password|passwd|key|signature|authorization|session)=[^&\s"']+/gi,
    replacement: '$1=[redacted]',
  },
  { pattern: /[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, replacement: '[email]' },
  {
    pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g,
    replacement: '[iban]',
  },
];

/** Masks what must never reach a log inside free text: tokens, credentials, emails, IBANs. */
export function scrubLogText(text: string): string {
  const scrubbed = SCRUBS.reduce(applyScrub, text);

  return scrubbed.length > MAX_STRING_LENGTH
    ? `${scrubbed.slice(0, MAX_STRING_LENGTH)}...[truncated]`
    : scrubbed;
}

/** The frames of an error's own stack, one `    at path:line:col` line each; see error-frames.ts. */
export function errorStackFrames(err: Error): string {
  return errorFrames(err)
    .map((frame) => `    at ${frame.filename}:${frame.lineno}:${frame.colno}`)
    .join('\n');
}

/** A logger context (`BankSyncProcessor`): a PascalCase class name, which a stack or a message never is. */
export function isLogContext(text: string): boolean {
  return CONTEXT.test(text);
}

export { errorType, errorCode } from '../../domain/observability/error-types.js';
export { errorType as errorKind } from '../../domain/observability/error-types.js';

/** Keeps the allow-listed keys; a value that fails its field's validator is logged as `invalid`. */
export function allowedLogFields(
  input: Readonly<Record<string, unknown>>,
): Record<string, LogValue> {
  const fields: Record<string, LogValue> = {};
  for (const [key, value] of Object.entries(input)) {
    const validator = FIELD_VALIDATORS[key];
    if (validator !== undefined) {
      fields[key] = validValue(validator, plainValue(key, value));
    }
  }

  return fields;
}

/** A free-text `reason` / `check` is the code `other`; a Date or a bigint is written as its string. */
function plainValue(key: string, value: unknown): unknown {
  if (typeof value === 'string' && key === 'reason') {
    return reasonCode(value);
  }
  if (typeof value === 'string' && key === 'check') {
    return checkCode(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? INVALID : value.toISOString();
  }

  return typeof value === 'bigint' ? value.toString() : value;
}

function validValue(validator: Validator, value: unknown): LogValue {
  if (!validator(value)) {
    return INVALID;
  }

  return typeof value === 'string' || typeof value === 'number' ? value : INVALID;
}

function applyScrub(text: string, scrub: Scrub): string {
  return text.replace(scrub.pattern, scrub.replacement);
}
