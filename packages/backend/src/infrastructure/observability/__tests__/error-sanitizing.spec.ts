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

/** [label, error, text that must never appear] */
const ROWS: readonly (readonly [string, () => Error, string])[] = [
  ['frame-shaped message', frameShaped, 'Kowalski'],
  ['message changed after the stack was captured', messageChangedAfterStack, 'Secret'],
  ['multi-line message', multiLine, 'Kowalski'],
  ['unknown error class', unknownClass, 'Kowalski'],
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

  it('keeps a real frame under the source root (positive control)', () => {
    const err = new Error('boom');
    const line = logged((logger) => logger.error(err));
    const output = sentryOutput(err);

    expect(line).toContain(REAL_FRAME);
    expect(output).toContain(REAL_FRAME);
  });
});
