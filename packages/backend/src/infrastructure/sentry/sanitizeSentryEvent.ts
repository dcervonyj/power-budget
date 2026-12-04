import type { ErrorEvent, EventHint, Exception, StackFrame } from '@sentry/node';
import { scrubSentryEvent } from '@power-budget/core';
import {
  LOGGABLE_ERROR_TYPES,
  FALLBACK_ERROR_TYPE,
} from '../../domain/observability/error-types.js';
import { errorFrames } from '../observability/error-frames.js';

const SDK_CONTEXTS: ReadonlySet<string> = new Set(['runtime', 'os', 'trace']);

/**
 * What leaves for Sentry (OPS-001): the same allow-list as a log line. An exception carries its
 * type (allow-listed, else `Error`) and nothing else: the message, the function names, the source
 * context and the variables are dropped, and so are the SDK's frames: it parses them out of the
 * stack text, whose first lines are the message (a frame-shaped message would pass as a frame).
 * The frames come from the original Error's structured call sites (error-frames.ts); no original
 * Error, no frames. After core's generic scrub (tokens, emails, IBANs).
 */
export function sanitizeSentryEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent {
  const scrubbed = scrubSentryEvent(event);
  delete scrubbed.message;
  delete scrubbed.logentry;
  // The request (url, query string, headers, cookies, body), the transaction name (`GET /path`)
  // and the breadcrumbs (urls, console text) hold raw paths and free text: none leaves.
  delete scrubbed.request;
  delete scrubbed.transaction;
  delete scrubbed.breadcrumbs;
  scrubbed.contexts = sdkContexts(scrubbed.contexts);
  if (scrubbed.exception?.values !== undefined) {
    const own = ownFrames(hint?.originalException);
    const last = scrubbed.exception.values.length - 1;
    scrubbed.exception.values = scrubbed.exception.values.map((exception, index) =>
      sanitizeException(exception, index === last ? own : []),
    );
  }

  return scrubbed;
}

/** Only the contexts the SDK fills itself (runtime, os, trace ids); `app`, `device` and custom ones can hold text. */
function sdkContexts(contexts: ErrorEvent['contexts']): ErrorEvent['contexts'] {
  return Object.fromEntries(
    Object.entries(contexts ?? {}).filter(([key]) => SDK_CONTEXTS.has(key)),
  );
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
