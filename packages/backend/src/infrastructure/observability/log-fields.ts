/**
 * The only structured fields a log line may carry (OPS-001). Anything else is dropped, so a
 * new field needs a deliberate entry here. No user data: no email, name, IBAN, amount, token
 * or transaction description. Ids are opaque UUIDs.
 */
export const ALLOWED_LOG_FIELDS: ReadonlySet<string> = new Set([
  'event',
  'context',
  'reqId',
  'method',
  'route',
  'statusCode',
  'durationMs',
  'port',
  'queue',
  'jobId',
  'attempt',
  'outboxId',
  'connectionId',
  'householdId',
  'provider',
  'outcome',
  'reason',
  'check',
  'lastSuccessAt',
  'windowHours',
  'count',
  'errType',
]);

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

/** Keeps the allow-listed keys with scalar values; strings are scrubbed. */
export function allowedLogFields(
  input: Readonly<Record<string, unknown>>,
): Record<string, LogValue> {
  const fields: Record<string, LogValue> = {};
  for (const [key, value] of Object.entries(input)) {
    const kept = ALLOWED_LOG_FIELDS.has(key) ? toLogValue(value) : undefined;
    if (kept !== undefined) {
      fields[key] = kept;
    }
  }

  return fields;
}

function applyScrub(text: string, scrub: Scrub): string {
  return text.replace(scrub.pattern, scrub.replacement);
}

function toLogValue(value: unknown): LogValue | undefined {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return scrubLogText(value);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }

  return undefined;
}
