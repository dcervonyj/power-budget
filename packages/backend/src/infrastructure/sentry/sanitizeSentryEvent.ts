import type { ErrorEvent, EventHint, Exception, StackFrame } from '@sentry/node';
import {
  LOGGABLE_ERROR_TYPES,
  FALLBACK_ERROR_TYPE,
} from '../../domain/observability/error-types.js';
import { errorFrames } from '../observability/error-frames.js';

const EVENT_ID = /^[0-9a-f]{32}$/;
const TRACE_ID = /^[0-9a-f]{32}$/;
const SPAN_ID = /^[0-9a-f]{16}$/;
const RELEASE = /^(?:[0-9a-f]{7,40}|\d+\.\d+\.\d+)$/;
const LEVELS: ReadonlySet<string> = new Set(['fatal', 'error', 'warning', 'log', 'info', 'debug']);
const ENVIRONMENTS: ReadonlySet<string> = new Set(['development', 'test', 'staging', 'production']);

/**
 * What leaves for Sentry (OPS-001): an event BUILT from an allow-list, never a copy with some
 * fields deleted, so a field nobody listed (tags, extra, user, server_name, fingerprint, logger,
 * sdk, modules, request, transaction, breadcrumbs, any context but trace) cannot leave. What is
 * kept is validated: event id and trace ids are hex of the fixed length, level and environment are
 * closed sets, the release is kept only when it is the release the app configured at init and has a
 * closed shape (a commit hash or a plain x.y.z, no suffix). An exception carries its type
 * (allow-listed, else `Error`) and nothing else: the message, the function names, the source
 * context, the variables and the mechanism are dropped, and so are the SDK's frames: it parses
 * them out of the stack text, whose first lines are the message (a frame-shaped message would pass
 * as a frame). The frames come from the original Error's structured call sites (error-frames.ts);
 * no original Error, no frames.
 */
export function sanitizeSentryEvent(
  event: ErrorEvent,
  hint?: EventHint,
  configuredRelease: string | null = null,
): ErrorEvent {
  const own = ownFrames(hint?.originalException);
  const exceptions = event.exception?.values ?? [];
  const last = exceptions.length - 1;
  const trace = traceContext(event.contexts?.['trace']);

  return {
    type: undefined,
    ...(matches(event.event_id, EVENT_ID) ? { event_id: event.event_id } : {}),
    ...(typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)
      ? { timestamp: event.timestamp }
      : {}),
    ...(event.platform === 'node' ? { platform: 'node' } : {}),
    ...(event.level !== undefined && LEVELS.has(event.level) ? { level: event.level } : {}),
    ...(event.environment !== undefined && ENVIRONMENTS.has(event.environment)
      ? { environment: event.environment }
      : {}),
    ...(matches(event.release, RELEASE) && event.release === configuredRelease
      ? { release: event.release }
      : {}),
    ...(trace === undefined ? {} : { contexts: { trace } }),
    ...(event.exception === undefined
      ? {}
      : {
          exception: {
            values: exceptions.map((exception, index) =>
              sanitizeException(exception, index === last ? own : []),
            ),
          },
        }),
  };
}

/** Only the hex ids of the trace context; op, status, data and origin are free-form, so dropped. */
function traceContext(trace: unknown): NonNullable<ErrorEvent['contexts']>['trace'] {
  if (typeof trace !== 'object' || trace === null) {
    return undefined;
  }
  const traceId: unknown = Reflect.get(trace, 'trace_id');
  const spanId: unknown = Reflect.get(trace, 'span_id');
  const parentSpanId: unknown = Reflect.get(trace, 'parent_span_id');
  if (!matches(traceId, TRACE_ID) || !matches(spanId, SPAN_ID)) {
    return undefined;
  }

  return {
    trace_id: traceId,
    span_id: spanId,
    ...(matches(parentSpanId, SPAN_ID) ? { parent_span_id: parentSpanId } : {}),
  };
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

/** Sentry lists frames oldest call first; V8 lists the innermost first. */
function ownFrames(original: unknown): StackFrame[] {
  if (!(original instanceof Error)) {
    return [];
  }

  return [...errorFrames(original)].reverse();
}

function sanitizeException(exception: Exception, frames: StackFrame[]): Exception {
  const type =
    exception.type !== undefined && LOGGABLE_ERROR_TYPES.has(exception.type)
      ? exception.type
      : FALLBACK_ERROR_TYPE;

  return { type, stacktrace: { frames } };
}
