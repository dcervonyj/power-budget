import type { ErrorEvent, EventHint, Exception, StackFrame } from '@sentry/node';
import { scrubSentryEvent } from '@power-budget/core';
import {
  LOGGABLE_ERROR_TYPES,
  FALLBACK_ERROR_TYPE,
} from '../../domain/observability/error-types.js';
import { errorStackFrames, safeFramePath } from '../observability/log-fields.js';

/**
 * What leaves for Sentry (OPS-001): the same allow-list as a log line. An exception carries its
 * type (allow-listed, else `Error`) and frames rebuilt from a known-root path and line:col; the
 * message, the function names, the source context and the variables are dropped. After core's
 * generic scrub (tokens, emails, IBANs). The SDK parses frames out of the whole stack text, a
 * frame-shaped line of the message included: when the original Error is known, only the frames
 * of its own stack (after the message, see errorStackFrames) are kept.
 */
export function sanitizeSentryEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent {
  const scrubbed = scrubSentryEvent(event);
  delete scrubbed.message;
  delete scrubbed.logentry;
  if (scrubbed.exception?.values !== undefined) {
    scrubbed.exception.values = scrubbed.exception.values.map((exception) =>
      sanitizeException(exception, ownFrames(hint?.originalException)),
    );
  }

  return scrubbed;
}

/** `path:line:col` of the error's own frames; undefined when the original is not an Error. */
function ownFrames(original: unknown): ReadonlySet<string> | undefined {
  if (!(original instanceof Error)) {
    return undefined;
  }

  return new Set(errorStackFrames(original).split('\n').map(frameKey));
}

function frameKey(line: string): string {
  return line.trim().replace(/^at /, '');
}

function sanitizeException(exception: Exception, own?: ReadonlySet<string>): Exception {
  const type =
    exception.type !== undefined && LOGGABLE_ERROR_TYPES.has(exception.type)
      ? exception.type
      : FALLBACK_ERROR_TYPE;
  const frames = exception.stacktrace?.frames ?? [];

  return { type, stacktrace: { frames: frames.flatMap((frame) => sanitizeFrame(frame, own)) } };
}

function sanitizeFrame(frame: StackFrame, own?: ReadonlySet<string>): StackFrame[] {
  const path = frame.filename === undefined ? undefined : safeFramePath(frame.filename);
  if (path === undefined || own?.has(`${path}:${frame.lineno}:${frame.colno}`) === false) {
    return [];
  }

  return [{ filename: path, lineno: frame.lineno, colno: frame.colno }];
}
