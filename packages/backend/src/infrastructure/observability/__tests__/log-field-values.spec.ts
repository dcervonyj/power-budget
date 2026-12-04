import { describe, it, expect } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { createRootLogger, PinoNestLogger } from '../app-logger.js';
import { ALLOWED_LOG_FIELDS, registerRouteTemplate } from '../log-fields.js';
import { sanitizeSentryEvent } from '../../sentry/sanitizeSentryEvent.js';

const UUID = '01900000-81f9-798c-8571-3fded10a77db';
const FREE_TEXT = 'kowalski';

registerRouteTemplate('/plans/:id');

function lineOf(emit: (logger: PinoNestLogger) => void): Record<string, unknown> {
  const lines: Record<string, unknown>[] = [];
  const root = createRootLogger({
    level: 'info',
    role: 'api',
    destination: { write: (line: string) => lines.push(JSON.parse(line)) },
  });
  emit(new PinoNestLogger(root));

  return lines[0] ?? {};
}

/** [field, a valid value, the value a free-text input gets] */
const ROWS: readonly (readonly [string, string | number, string])[] = [
  ['context', 'BankSyncProcessor', 'unlisted_context'],
  ['reqId', UUID, 'invalid'],
  ['method', 'GET', 'invalid'],
  ['route', '/plans/:id', 'unmatched'],
  ['statusCode', 503, 'invalid'],
  ['durationMs', 12, 'invalid'],
  ['port', 3000, 'invalid'],
  ['queue', 'bank-sync', 'invalid'],
  ['jobId', '42', 'invalid'],
  ['attempt', 2, 'invalid'],
  ['outboxId', UUID, 'invalid'],
  ['connectionId', UUID, 'invalid'],
  ['householdId', UUID, 'invalid'],
  ['accountId', UUID, 'invalid'],
  ['transactionId', UUID, 'invalid'],
  ['planId', UUID, 'invalid'],
  ['userId', UUID, 'invalid'],
  ['exportId', UUID, 'invalid'],
  ['provider', 'enable_banking', 'invalid'],
  ['outcome', 'sent', 'invalid'],
  ['reason', 'send_failed', 'other'],
  ['check', 'database', 'other'],
  ['lastSuccessAt', '2026-10-20T10:00:00.000Z', 'invalid'],
  ['slot', '2026-10-21T06:00:00.000Z', 'invalid'],
  ['date', '2026-10-20', 'invalid'],
  ['windowHours', 24, 'invalid'],
  ['count', 3, 'invalid'],
  ['rowIndex', 0, 'invalid'],
  ['purged', 1, 'invalid'],
  ['failed', 0, 'invalid'],
  ['saved', 5, 'invalid'],
  ['rejected', 2, 'invalid'],
  ['trigger', 'scheduled', 'invalid'],
  ['errType', 'TypeError', 'invalid'],
  ['errCode', 'ECONNRESET', 'invalid'],
];

describe('log field values (post5b F2)', () => {
  it('has a row for every allowed field (event is covered by the message tests)', () => {
    expect(ROWS.map(([field]) => field).sort()).toEqual(
      [...ALLOWED_LOG_FIELDS].filter((field) => field !== 'event').sort(),
    );
  });

  it.each(ROWS)('%s: a valid value is logged as is (positive control)', (field, valid) => {
    const line = lineOf((logger) => logger.log({ event: 'api_listening', [field]: valid }));

    expect(line[field]).toBe(valid);
  });

  it.each(ROWS)('%s: a free-text value is never logged', (field, _valid, replaced) => {
    const line = lineOf((logger) => logger.log({ event: 'api_listening', [field]: FREE_TEXT }));

    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
    expect(line[field]).toBe(replaced);
  });

  it.each(ROWS)('%s: a value of another type is never logged as is', (field) => {
    const line = lineOf((logger) => logger.log({ event: 'api_listening', [field]: -1.5 }));

    expect(line[field]).not.toBe(-1.5);
  });

  it('an unlisted event value is never logged, in the message or the event field', () => {
    const line = lineOf((logger) => logger.log({ event: FREE_TEXT }));

    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
  });

  it.each(ROWS)('%s: a Sentry event carries no tag, extra or context value', (field) => {
    const event: ErrorEvent = {
      type: undefined,
      tags: { [field]: FREE_TEXT },
      extra: { [field]: FREE_TEXT },
      contexts: { custom: { [field]: FREE_TEXT } },
      exception: { values: [{ type: 'Error', value: FREE_TEXT }] },
    };

    expect(JSON.stringify(sanitizeSentryEvent(event))).not.toContain(FREE_TEXT);
  });
});

describe('Nest framework lines (post5b F1)', () => {
  it('logs no free text under a framework context', () => {
    const line = lineOf((logger) => logger.error(FREE_TEXT, 'NestApplication'));

    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
    expect(line['msg']).toBe('unlisted_message');
  });

  it('logs a dynamic boot line as nest_framework and the context, never its text', () => {
    const line = lineOf((logger) => logger.log('Mapped {/kowalski, GET} route', 'RouterExplorer'));

    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
    expect(line).toMatchObject({ msg: 'nest_framework', context: 'RouterExplorer' });
  });

  it('logs a module dependency line as nest_framework', () => {
    const line = lineOf((logger) =>
      logger.log('AppModule dependencies initialized', 'InstanceLoader'),
    );

    expect(line).toMatchObject({ msg: 'nest_framework', context: 'InstanceLoader' });
  });

  it('logs a fixed Nest boot string as is (positive control)', () => {
    const line = lineOf((logger) => {
      logger.log('Nest application successfully started', 'NestApplication');
    });

    expect(line).toMatchObject({ msg: 'Nest application successfully started' });
  });
});
