import { describe, it, expect } from 'vitest';
import { Logger } from '@nestjs/common';
import { createRootLogger, PinoNestLogger, requestContext } from '../app-logger.js';
import { errorStackFrames, scrubLogText } from '../log-fields.js';

const JWT_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIwMTkwMDAwMCJ9.c2lnbmF0dXJlLXNpZ25hdHVyZQ';

function capture(level: 'info' | 'trace' = 'info') {
  const lines: Record<string, unknown>[] = [];
  const root = createRootLogger({
    level,
    role: 'api',
    destination: {
      write: (line: string) => {
        lines.push(JSON.parse(line));
      },
    },
  });

  return { lines, logger: new PinoNestLogger(root) };
}

describe('PinoNestLogger', () => {
  it('writes one JSON line with service, level, time, context and message', () => {
    const { lines, logger } = capture();

    logger.log('Nest application successfully started', 'NestApplication');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      level: 'info',
      time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      service: 'power-budget-api',
      context: 'NestApplication',
      msg: 'Nest application successfully started',
    });
  });

  it('keeps only allow-listed fields of a structured event', () => {
    const { lines, logger } = capture();

    logger.warn(
      {
        event: 'notification_failed',
        outboxId: '01900000-81f9-798c-8571-3fded10a77db',
        attempt: 2,
        email: 'ann@example.com',
        description: 'BLIK payment to Jan Kowalski',
        amountMinor: 12345,
        iban: 'PL61109010140000071219812874',
        accessToken: JWT_TOKEN,
        payload: { link: 'https://app.example/auth/magic-link?token=abc' },
      },
      'DispatchNotificationProcessor',
    );

    expect(lines[0]).toEqual({
      level: 'warn',
      time: expect.stringMatching(/Z$/),
      service: 'power-budget-api',
      context: 'DispatchNotificationProcessor',
      event: 'notification_failed',
      outboxId: '01900000-81f9-798c-8571-3fded10a77db',
      attempt: 2,
      msg: 'notification_failed',
    });
  });

  it('scrubs tokens, credentials, emails and IBANs from text, allowed fields and errors', () => {
    const { lines, logger } = capture();
    const secretText = [
      `Authorization: Bearer ${JWT_TOKEN}`,
      'GET /auth/magic-link?token=abc123&x=1',
      'postgresql://app:hunter2@db.internal:5432/pb',
      'mail to ann@example.com bounced',
      'account PL61 1090 1014 0000 0712 1981 2874',
    ].join(' | ');

    logger.warn(secretText, 'Ctx');
    logger.warn({
      event: 'readiness_check_failed',
      check: 'database',
      reason: 'check_failed',
      errType: 'Error',
    });
    logger.error(new Error(secretText), 'Ctx');
    logger.error(secretText, `Error: ${secretText}\n    at handler (file.js:1:1)`, 'Ctx');

    const written = JSON.stringify(lines);
    expect(lines).toHaveLength(4);
    for (const leaked of [JWT_TOKEN, 'abc123', 'hunter2', 'ann@example.com', '1090', '2874']) {
      expect(written).not.toContain(leaked);
    }
    expect(lines[0]?.['msg']).toBe(
      'Authorization: Bearer [jwt] | GET /auth/magic-link?token=[redacted]&x=1 | ' +
        'postgresql://[credentials]@db.internal:5432/pb | mail to [email] bounced | account [iban]',
    );
  });

  it('logs an error by type and stack frames only: its free-text message never reaches the line', () => {
    const { lines, logger } = capture();
    const description = 'BLIK payment to Jan Kowalski for flat rent';

    logger.error(new Error(description), 'Ctx');
    logger.error('failed', `Error: ${description}\n    at handler (file.js:1:1)`, 'Ctx');
    logger.warn({ event: 'notification_failed', reason: description, errType: 'Error' });
    logger.warn({ event: 'notification_dropped', reason: 'recipient_not_found' });

    expect(JSON.stringify(lines)).not.toMatch(/Kowalski|BLIK|flat rent/);
    expect(lines[0]).toMatchObject({ msg: 'Error', err: { errType: 'Error' } });
    expect(JSON.stringify(lines[0]?.['err'])).not.toContain(description);
    expect(lines[1]?.['stack']).toBe('    at handler (file.js:1:1)');
    expect(lines[2]).not.toHaveProperty('reason');
    expect(lines[2]).toMatchObject({ errType: 'Error' });
    expect(lines[3]).toMatchObject({ reason: 'recipient_not_found' });
  });

  it('keeps only well-formed frames of a stack: a message line starting with "at " is dropped', () => {
    const { lines, logger } = capture();
    const stack = [
      'Error: payment failed',
      'at BLIK payment to Jan Kowalski',
      '    at BLIK payment to Jan Kowalski for flat rent',
      '    at handler (/app/dist/file.js:10:5)',
      '    at async run (file:///app/dist/run.js:3:9)',
      '    at /app/dist/main.js:1:1',
    ].join('\n');

    logger.error('failed', stack, 'Ctx');

    expect(lines[0]?.['stack']).toBe(
      [
        '    at handler (/app/dist/file.js:10:5)',
        '    at async run (file:///app/dist/run.js:3:9)',
        '    at /app/dist/main.js:1:1',
      ].join('\n'),
    );
    expect(JSON.stringify(lines)).not.toMatch(/Kowalski|BLIK/);
  });

  it('cuts a frame-shaped message off an error stack before parsing it (error object and Nest facade)', () => {
    const { lines, logger } = capture();
    const message = 'rent\n    at Kowalski (flat:1:1)\n    at /BLIK/payment:2:2';
    const err = new Error(message);

    logger.error(err, 'Ctx');
    logger.error('failed', errorStackFrames(err), 'Ctx');

    expect(JSON.stringify(lines)).not.toMatch(/Kowalski|BLIK|rent/);
    expect(lines[0]?.['err']).toMatchObject({ errType: 'Error' });
    expect(String(lines[0]?.['err'] && Reflect.get(lines[0]['err'], 'stack'))).toMatch(
      /app-logger\.spec\.ts:\d+:\d+/,
    );
  });

  it('never takes a stack for the context when the caller passes no context', () => {
    const { lines, logger } = capture();

    logger.error('failed', 'Error: BLIK to Jan Kowalski\n    at handler (/app/file.js:1:2)');

    expect(lines[0]).not.toHaveProperty('context');
    expect(lines[0]?.['stack']).toBe('    at handler (/app/file.js:1:2)');
    expect(JSON.stringify(lines)).not.toMatch(/Kowalski|BLIK/);
  });

  it('leaves plain text, ids and numbers untouched', () => {
    expect(scrubLogText('sync run 01900000-bc3f-7172-888b-8556e34db1e3 fetched 12 in 340 ms')).toBe(
      'sync run 01900000-bc3f-7172-888b-8556e34db1e3 fetched 12 in 340 ms',
    );
  });

  it('adds the request id inside a request and none outside it', () => {
    const { lines, logger } = capture();

    requestContext.run({ reqId: 'req-12345678' }, () => logger.log('inside', 'Ctx'));
    logger.log('outside', 'Ctx');

    expect(lines.map((line) => [line['msg'], line['reqId']])).toEqual([
      ['inside', 'req-12345678'],
      ['outside', undefined],
    ]);
  });

  it('drops lines below the configured level', () => {
    const { lines, logger } = capture();

    logger.debug('detail', 'Ctx');
    logger.verbose('more detail', 'Ctx');

    expect(lines).toEqual([]);
  });

  it('serves the Nest Logger facade (context appended by Nest)', () => {
    const { lines, logger } = capture();
    Logger.overrideLogger(logger);
    try {
      new Logger('Alert').error({ event: 'missed_sync', windowHours: 24, name: 'Ann' });
    } finally {
      Logger.overrideLogger(['error', 'warn']);
    }

    expect(lines[0]).toMatchObject({
      level: 'error',
      context: 'Alert',
      event: 'missed_sync',
      windowHours: 24,
      msg: 'missed_sync',
    });
    expect(lines[0]).not.toHaveProperty('name');
  });
});
