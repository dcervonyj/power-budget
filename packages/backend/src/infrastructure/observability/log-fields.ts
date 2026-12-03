import { resolve } from 'node:path';
import { LOGGABLE_ERROR_TYPES } from '../../domain/observability/error-types.js';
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
  'errCode',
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

/** Where a stack frame may point: the app's own `src`/`dist/src` tree, `node_modules`, `node:` builtins. */
const APP_ROOT = resolve(__dirname, '../..');
const PATH_TAIL = /^[\w@.+/-]+$/;
const FRAME_LOCATION = /^\s+at\s.*?([^\s()]+):(\d+):(\d+)\)?$/;

/**
 * A path a frame may carry: under a known root, only safe characters (no space, so no sentence),
 * no `..`. Anything else is not logged. The result is relative to its root.
 */
export function safeFramePath(raw: string): string | undefined {
  const path = raw.replace(/^file:\/\//, '');
  const modules = path.lastIndexOf('/node_modules/');
  const tail = tailUnderRoot(path, modules);
  const safe = tail !== undefined && PATH_TAIL.test(tail) && !tail.includes('..');

  return safe ? tail : undefined;
}

function tailUnderRoot(path: string, modulesAt: number): string | undefined {
  if (path.startsWith('node:')) {
    return path;
  }
  if (modulesAt >= 0) {
    return `node_modules/${path.slice(modulesAt + '/node_modules/'.length)}`;
  }

  return path.startsWith(`${APP_ROOT}/`) ? `app/${path.slice(APP_ROOT.length + 1)}` : undefined;
}

/**
 * Frames rebuilt from nothing but a known-root path and line:col. A line that is not a frame, or
 * whose path is outside the known roots, is dropped, so no message text (frame-shaped or not)
 * can come through: the function name is never copied.
 */
export function stackFrames(stack: string): string {
  const frames: string[] = [];
  for (const line of stack.split('\n')) {
    const location = FRAME_LOCATION.exec(line);
    const path = location?.[1] === undefined ? undefined : safeFramePath(location[1]);
    if (path !== undefined) {
      frames.push(`    at ${path}:${location?.[2] ?? ''}:${location?.[3] ?? ''}`);
    }
  }

  return frames.join('\n');
}

/**
 * The frames of an error's own stack. The current message is located in the stack and cut off
 * first; when it cannot be found (the message changed after the stack was captured, so the
 * stack header holds another, unknown text) the stack is dropped altogether.
 */
export function errorStackFrames(err: Error): string {
  const stack = err.stack ?? '';
  if (err.message === '') {
    return stackFrames(stack);
  }
  const messageAt = stack.indexOf(err.message);

  return messageAt < 0 ? '' : stackFrames(stack.slice(messageAt + err.message.length));
}

/** A logger context (`BankSyncProcessor`): a short identifier, which a stack or a message never is. */
export function isLogContext(text: string): boolean {
  return /^[\w.$-]{1,64}$/.test(text);
}

export { errorType, errorCode } from '../../domain/observability/error-types.js';
export { errorType as errorKind } from '../../domain/observability/error-types.js';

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

  if (key === 'errType') {
    return typeof value === 'string' && LOGGABLE_ERROR_TYPES.has(value);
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
