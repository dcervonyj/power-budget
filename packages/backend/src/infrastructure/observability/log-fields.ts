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

/**
 * `reason` is a machine code (`recipient_not_found`), never free text: an error message can
 * carry a transaction description or a name that no pattern recognises. Anything else is dropped.
 */
const REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;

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

/** One V8 frame: `    at fn (file:1:2)`, `    at async fn (file:1:2)` or `    at file:1:2`. No other text fits. */
const STACK_FRAME =
  /^\s+at (?:(async )?([\w$.<>[\]]+(?: \[as [\w$]+\])?) \((\S+:\d+:\d+)\)|(\S+:\d+:\d+))$/;

/**
 * Only well-formed frames, rebuilt from their parts. A stack starts with the error message
 * (free text, possibly many lines, any of which may begin with `at `); a line that is not
 * exactly one frame is dropped, and the message is never copied.
 */
export function stackFrames(stack: string): string {
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const frame = STACK_FRAME.exec(line);
    if (frame !== null) {
      frames.push(rebuildFrame(frame));
    }
  }

  return scrubLogText(frames.join('\n'));
}

/**
 * The frames of an error's own stack. The message (free text, possibly multi-line and
 * frame-shaped: `    at Jan Kowalski (flat:1:1)`) is cut off first, so only what follows it is parsed.
 */
export function errorStackFrames(err: Error): string {
  const stack = err.stack ?? '';
  const messageAt = err.message === '' ? -1 : stack.indexOf(err.message);
  const afterMessage = messageAt < 0 ? stack : stack.slice(messageAt + err.message.length);

  return stackFrames(afterMessage);
}

/** A logger context (`BankSyncProcessor`): a short identifier, which a stack or a message never is. */
export function isLogContext(text: string): boolean {
  return /^[\w.$-]{1,64}$/.test(text);
}

function rebuildFrame(frame: RegExpExecArray): string {
  const [, asyncPrefix, fn, location, bareLocation] = frame;

  return bareLocation === undefined
    ? `    at ${asyncPrefix ?? ''}${fn ?? ''} (${location ?? ''})`
    : `    at ${bareLocation}`;
}

/** The kind of a thrown value (`TypeError`), never its message. */
export function errorKind(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}

/** Keeps the allow-listed keys with scalar values; strings are scrubbed, `reason` must be a code. */
export function allowedLogFields(
  input: Readonly<Record<string, unknown>>,
): Record<string, LogValue> {
  const fields: Record<string, LogValue> = {};
  for (const [key, value] of Object.entries(input)) {
    const kept = isLoggable(key, value) ? toLogValue(value) : undefined;
    if (kept !== undefined) {
      fields[key] = kept;
    }
  }

  return fields;
}

function isLoggable(key: string, value: unknown): boolean {
  if (!ALLOWED_LOG_FIELDS.has(key)) {
    return false;
  }

  return key !== 'reason' || (typeof value === 'string' && REASON_CODE.test(value));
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
