import * as Sentry from '@sentry/node';
import type { ErrorEvent, EventHint } from '@sentry/node';
import { sentryScrubOptions } from '@power-budget/core';
import type { AppConfig } from '../../config/AppConfig.js';
import { sanitizeSentryEvent } from './sanitizeSentryEvent.js';

export function initSentry(config: AppConfig): void {
  Sentry.init({
    dsn: config.sentryDsn ?? undefined,
    environment: config.nodeEnv,
    release: config.sentryRelease ?? undefined,
    ...sentryScrubOptions,
    beforeSend: sanitizerFor(config.sentryRelease),
  });
}

function sanitizerFor(release: string | null): (event: ErrorEvent, hint: EventHint) => ErrorEvent {
  function sanitize(event: ErrorEvent, hint: EventHint): ErrorEvent {
    return sanitizeSentryEvent(event, hint, release);
  }

  return sanitize;
}
