import { createMock } from '@golevelup/ts-vitest';
import { sentryScrubOptions } from '@power-budget/core';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../config/AppConfig.js';
import type { ErrorEvent } from '@sentry/node';
import { sanitizeSentryEvent } from './sanitizeSentryEvent.js';
import { initSentry } from './initSentry.js';

vi.mock('@sentry/node', () => ({ init: vi.fn() }));
import { init } from '@sentry/node';

describe('initSentry', () => {
  it('passes all scrub hooks to Sentry', () => {
    initSentry(
      createMock<AppConfig>({ sentryDsn: 'dsn', nodeEnv: 'production', sentryRelease: 'v1' }),
    );
    expect(init).toHaveBeenCalledWith({
      dsn: 'dsn',
      environment: 'production',
      release: 'v1',
      ...sentryScrubOptions,
      beforeSend: expect.any(Function),
    });
  });

  it('hands the configured release to the sanitizer', () => {
    initSentry(createMock<AppConfig>({ sentryRelease: '0123abc' }));
    const options = vi.mocked(init).mock.calls.at(-1)?.[0];
    const event = createMock<ErrorEvent>({ release: '0123abc' });
    const other = createMock<ErrorEvent>({ release: '0123abd' });

    expect(options?.beforeSend?.(event, {})).toEqual(sanitizeSentryEvent(event, {}, '0123abc'));
    expect(options?.beforeSend?.(other, {})).not.toHaveProperty('release');
  });
});
