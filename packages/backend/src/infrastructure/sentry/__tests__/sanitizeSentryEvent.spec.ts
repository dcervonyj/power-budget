import { describe, it, expect } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { sanitizeSentryEvent } from '../sanitizeSentryEvent.js';

const FREE_TEXT = 'Kowalski';
const TRACE_ID = '0123456789abcdef0123456789abcdef';
const SPAN_ID = '0123456789abcdef';

/** A raw event as the SDK could hand it over: free-form keys are exactly what is under test. */
function eventWith(fields: Record<string, unknown>): ErrorEvent {
  return JSON.parse(JSON.stringify({ type: undefined, ...fields }));
}

function sanitizedText(fields: Record<string, unknown>): string {
  return JSON.stringify(sanitizeSentryEvent(eventWith(fields)));
}

/** [site, an event field holding free text] */
const SITES: readonly (readonly [string, Record<string, unknown>])[] = [
  ['contexts.runtime.name', { contexts: { runtime: { name: FREE_TEXT } } }],
  ['contexts.os.name', { contexts: { os: { name: FREE_TEXT } } }],
  ['contexts.app.app_name', { contexts: { app: { app_name: FREE_TEXT } } }],
  ['contexts.device', { contexts: { device: { name: FREE_TEXT } } }],
  ['contexts.custom', { contexts: { custom: { name: FREE_TEXT } } }],
  [
    'contexts.trace.op',
    { contexts: { trace: { trace_id: TRACE_ID, span_id: SPAN_ID, op: FREE_TEXT } } },
  ],
  [
    'contexts.trace.status',
    { contexts: { trace: { trace_id: TRACE_ID, span_id: SPAN_ID, status: FREE_TEXT } } },
  ],
  [
    'contexts.trace.origin',
    { contexts: { trace: { trace_id: TRACE_ID, span_id: SPAN_ID, origin: FREE_TEXT } } },
  ],
  [
    'contexts.trace.data',
    { contexts: { trace: { trace_id: TRACE_ID, span_id: SPAN_ID, data: { name: FREE_TEXT } } } },
  ],
  ['contexts.trace.trace_id', { contexts: { trace: { trace_id: FREE_TEXT, span_id: SPAN_ID } } }],
  ['contexts.trace.span_id', { contexts: { trace: { trace_id: TRACE_ID, span_id: FREE_TEXT } } }],
  [
    'contexts.trace.parent_span_id',
    { contexts: { trace: { trace_id: TRACE_ID, span_id: SPAN_ID, parent_span_id: FREE_TEXT } } },
  ],
  ['tags', { tags: { name: FREE_TEXT } }],
  ['extra', { extra: { name: FREE_TEXT } }],
  ['user', { user: { username: FREE_TEXT } }],
  ['server_name', { server_name: FREE_TEXT }],
  ['environment', { environment: FREE_TEXT }],
  ['fingerprint', { fingerprint: [FREE_TEXT] }],
  ['level', { level: FREE_TEXT }],
  ['logger', { logger: FREE_TEXT }],
  ['event_id', { event_id: FREE_TEXT }],
  ['platform', { platform: FREE_TEXT }],
  ['sdk', { sdk: { name: FREE_TEXT } }],
  ['modules', { modules: { [FREE_TEXT]: '1.0.0' } }],
  ['transaction', { transaction: `GET /${FREE_TEXT}` }],
  ['request', { request: { url: `/${FREE_TEXT}`, headers: { a: FREE_TEXT } } }],
  ['breadcrumbs', { breadcrumbs: [{ message: FREE_TEXT }] }],
  ['message', { message: FREE_TEXT }],
  ['exception value', { exception: { values: [{ type: 'Error', value: FREE_TEXT }] } }],
  ['exception type', { exception: { values: [{ type: FREE_TEXT }] } }],
  [
    'exception mechanism',
    {
      exception: {
        values: [{ type: 'Error', mechanism: { type: FREE_TEXT, data: { a: FREE_TEXT } } }],
      },
    },
  ],
  [
    'exception frames',
    {
      exception: {
        values: [
          { type: 'Error', stacktrace: { frames: [{ filename: FREE_TEXT, function: FREE_TEXT }] } },
        ],
      },
    },
  ],
];

describe('sanitizeSentryEvent: nothing free-form leaves (post5d F1)', () => {
  it.each(SITES)('%s with free text is removed', (_site, fields) => {
    expect(sanitizedText(fields)).not.toContain(FREE_TEXT);
  });

  it('keeps the validated fields (positive control)', () => {
    const event = sanitizeSentryEvent(
      eventWith({
        event_id: TRACE_ID,
        level: 'error',
        environment: 'production',
        release: '0123abc',
        platform: 'node',
        contexts: {
          trace: { trace_id: TRACE_ID, span_id: SPAN_ID, parent_span_id: SPAN_ID, op: 'x' },
        },
      }),
      undefined,
      '0123abc',
    );

    expect(event).toEqual({
      type: undefined,
      event_id: TRACE_ID,
      level: 'error',
      environment: 'production',
      release: '0123abc',
      platform: 'node',
      contexts: { trace: { trace_id: TRACE_ID, span_id: SPAN_ID, parent_span_id: SPAN_ID } },
    });
  });

  it('keeps an allow-listed exception type (positive control)', () => {
    const event = sanitizeSentryEvent(
      eventWith({ exception: { values: [{ type: 'TypeError' }] } }),
    );

    expect(event.exception?.values?.[0]?.type).toBe('TypeError');
  });
});

describe('sanitizeSentryEvent: only the configured release leaves (post5f F1)', () => {
  const release = (value: string, configured: string | null): unknown =>
    sanitizeSentryEvent(eventWith({ release: value }), undefined, configured).release;

  it('removes a semver with a "-" suffix', () => {
    expect(release(`1.2.3-${FREE_TEXT}`, `1.2.3-${FREE_TEXT}`)).toBeUndefined();
    expect(release(`1.2.3-${FREE_TEXT}`, '1.2.3')).toBeUndefined();
  });

  it('removes a semver with a "+" suffix', () => {
    expect(release(`1.2.3+${FREE_TEXT}`, `1.2.3+${FREE_TEXT}`)).toBeUndefined();
    expect(release(`1.2.3+${FREE_TEXT}`, '1.2.3')).toBeUndefined();
  });

  it('removes a hex release that is not the configured one', () => {
    expect(release('0123abd', '0123abc')).toBeUndefined();
    expect(release('0123abc', null)).toBeUndefined();
  });

  it('keeps the configured hex release', () => {
    expect(release('0123abc', '0123abc')).toBe('0123abc');
  });

  it('keeps a plain x.y.z when it is the configured release', () => {
    expect(release('1.2.3', '1.2.3')).toBe('1.2.3');
  });

  it('removes free text even when configured', () => {
    expect(release(FREE_TEXT, FREE_TEXT)).toBeUndefined();
  });
});
