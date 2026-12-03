import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import type { ErrorEvent } from '@sentry/node';
import { createRootLogger, PinoNestLogger } from '../app-logger.js';
import { sanitizeSentryEvent } from '../../sentry/sanitizeSentryEvent.js';

const SRC = resolve(__dirname, '../../..');
const REAL_FRAME = 'app/infrastructure/observability/__tests__/error-sanitizing.spec.ts';

class Kowalski extends Error {}

function logged(emit: (logger: PinoNestLogger) => void): string {
  const lines: string[] = [];
  const root = createRootLogger({
    level: 'info',
    role: 'api',
    destination: { write: (line: string) => lines.push(line) },
  });
  emit(new PinoNestLogger(root));

  return lines.join('\n');
}

const STACK_LINE = /^\s+at\s(.*?)\s?\(?([^\s()]+):(\d+):(\d+)\)?$/;

/** The event the SDK builds for an exception: type, message, and one frame per stack line. */
function eventOf(err: Error): ErrorEvent {
  const frames = (err.stack ?? '').split('\n').flatMap((line) => {
    const match = STACK_LINE.exec(line);

    return match === null
      ? []
      : [
          {
            function: match[1],
            filename: match[2],
            lineno: Number(match[3]),
            colno: Number(match[4]),
          },
        ];
  });

  return {
    type: undefined,
    message: err.message,
    exception: {
      values: [{ type: err.constructor.name, value: err.stack, stacktrace: { frames } }],
    },
  };
}

function sentryOutput(err: Error): string {
  return JSON.stringify(sanitizeSentryEvent(eventOf(err), { originalException: err }));
}

function frameShaped(): Error {
  return new Error(`at Kowalski (${SRC}/Kowalski.js:1:1)`);
}

function messageChangedAfterStack(): Error {
  const err = new Error('first message');
  err.message = 'changed message';
  err.stack = (err.stack ?? '').replace(
    'first message',
    `\n    at original (${SRC}/Secret.js:3:3)`,
  );

  return err;
}

function multiLine(): Error {
  return new Error(`line one\n    at Kowalski (${SRC}/Kowalski.js:1:1)\nrent for Jan Kowalski`);
}

function unknownClass(): Error {
  const err = new Kowalski('rent for Jan Kowalski');

  return err;
}

function pathLike(): Error {
  const err = new Error('boom');
  err.stack = `Error: boom\n    at run (${SRC}/Jan Kowalski rent 12 EUR/x.js:1:2)\n    at run (/tmp/Jan Kowalski/x.js:1:2)`;

  return err;
}

/** r5 F7: the stack of a frame-shaped message (a real file, so only the header check protects). */
function messageEmptiedAfterStack(): Error {
  const err = new Error(`at\n    at x (${__filename}:98765:4321)`);
  // Reading the stack formats it now, with the frame-shaped message in its header.
  expect(err.stack).toContain('98765');
  err.message = '';

  return err;
}

/** [label, error, text that must never appear] */
const ROWS: readonly (readonly [string, () => Error, string])[] = [
  ['frame-shaped message', frameShaped, 'Kowalski'],
  ['message changed after the stack was captured', messageChangedAfterStack, 'Secret'],
  ['multi-line message', multiLine, 'Kowalski'],
  ['unknown error class', unknownClass, 'Kowalski'],
  [
    'message set to empty after a frame-shaped stack capture (r5 F7)',
    messageEmptiedAfterStack,
    '98765',
  ],
  ['description inside a path (spaces, outside root)', pathLike, 'Jan Kowalski'],
];

describe('error sanitizing: no free text in a log line or a Sentry event', () => {
  it.each(ROWS)('%s: absent from the pino line', (_label, build, secret) => {
    const line = logged((logger) => logger.error(build()));

    expect(line).not.toContain(secret);
    expect(line).toContain('"errType"');
  });

  it.each(ROWS)('%s: absent from the Sentry event', (_label, build, secret) => {
    const output = sentryOutput(build());

    expect(output).not.toContain(secret);
  });

  it('free-text reason is dropped, a machine code is kept', () => {
    const line = logged((logger) => {
      logger.log({ event: 'x', reason: 'rent for Jan Kowalski' });
      logger.log({ event: 'y', reason: 'recipient_not_found' });
    });

    expect(line).not.toContain('Kowalski');
    expect(line).toContain('recipient_not_found');
  });

  it('r5 F1: reason "kowalski" is logged as "other", a listed code is kept', () => {
    const line = logged((logger) => {
      logger.warn({ event: 'x', reason: 'kowalski' });
      logger.warn({ event: 'y', reason: 'send_failed' });
    });

    expect(line).not.toContain('kowalski');
    expect(line).toContain('"reason":"other"');
    expect(line).toContain('"reason":"send_failed"');
  });

  it('r5 F5: a string stack parameter is never logged (pino line)', () => {
    const line = logged((logger) => {
      logger.error('failed', 'at /node_modules/kowalski:1:1', 'Ctx');
      logger.error('failed', `Error: x\n    at ${__filename}:98765:4321`, 'Ctx');
    });

    expect(line).not.toContain('kowalski');
    expect(line).not.toContain('98765');
  });

  it('post5 F5/F7: a frame-shaped message line never becomes a frame (pino line and Sentry)', () => {
    const verbatim = new Error(`x\n    at ${__filename}:98765:4321`);
    expect(verbatim.stack).toContain('98765');
    verbatim.message = 'x';

    const line = logged((logger) => logger.error(verbatim));
    const output = sentryOutput(verbatim);

    expect(line).not.toContain('98765');
    expect(output).not.toContain('98765');
    expect(line).toContain(REAL_FRAME);
    expect(output).toContain(REAL_FRAME);
  });

  it('post5 F5/F7: a nonexistent-file frame-shaped message is not a frame either', () => {
    const err = new Error('x\n    at /real/app/file.js:98765:4321');
    expect(err.stack).toContain('98765');
    err.message = 'x';

    expect(logged((logger) => logger.error(err))).not.toContain('98765');
    expect(sentryOutput(err)).not.toContain('98765');
  });

  it('post5 F7: without the original Error the SDK frames are dropped from the Sentry event', () => {
    const event: ErrorEvent = {
      type: undefined,
      exception: {
        values: [
          {
            type: 'Error',
            stacktrace: {
              frames: [
                { filename: '/node_modules/kowalski', lineno: 1, colno: 1 },
                { filename: __filename, lineno: 98765, colno: 4321 },
              ],
            },
          },
        ],
      },
    };

    const output = JSON.stringify(sanitizeSentryEvent(event));

    expect(output).not.toContain('kowalski');
    expect(output).not.toContain('98765');
  });

  it('post5 F1: a free-text message (logger.error / logger.log) is never logged', () => {
    const line = logged((logger) => {
      logger.error('kowalski', 'Ctx');
      logger.log('kowalski');
      logger.warn('kowalski', 'BankSyncProcessor');
      logger.warn({ event: 'kowalski' });
    });

    expect(line).not.toContain('kowalski');
    expect(line.match(/"msg":"unlisted_message"/g)).toHaveLength(4);
  });

  it('post5 F1: a listed event and a Nest framework line are logged (positive control)', () => {
    const line = logged((logger) => {
      logger.log({ event: 'api_listening' }, 'Bootstrap');
      logger.log('Nest application successfully started', 'NestApplication');
    });

    expect(line).toContain('"msg":"api_listening"');
    expect(line).toContain('"msg":"Nest application successfully started"');
  });

  it('keeps a real frame under the source root (positive control)', () => {
    const err = new Error('boom');
    const line = logged((logger) => logger.error(err));
    const output = sentryOutput(err);

    expect(line).toContain(REAL_FRAME);
    expect(output).toContain(REAL_FRAME);
  });
});
