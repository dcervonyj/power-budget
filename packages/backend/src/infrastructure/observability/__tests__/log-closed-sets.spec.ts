import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { createRootLogger, PinoNestLogger } from '../app-logger.js';
import { registerRouteTemplate } from '../log-fields.js';
import { LOG_CONTEXTS } from '../../../domain/observability/log-events.js';
import { BankSyncProcessor } from '../../bank/BankSyncProcessor.js';
import { sanitizeSentryEvent } from '../../sentry/sanitizeSentryEvent.js';

const FREE_TEXT = 'kowalski';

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

function sentryText(fields: Partial<ErrorEvent>): string {
  const event: ErrorEvent = { type: undefined, ...fields };

  return JSON.stringify(sanitizeSentryEvent(event));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }

    return path.endsWith('.ts') && !/\.spec\.ts$|__tests__|\/test\//.test(path) ? [path] : [];
  });
}

registerRouteTemplate('/accounts/:id');

/** [context passed to the logger, the context the line carries] */
const CONTEXTS: readonly (readonly [string, string])[] = [
  ['Kowalski', 'unlisted_context'],
  ['NestApplication', 'NestApplication'],
  [BankSyncProcessor.name, 'BankSyncProcessor'],
];

/** [route passed, the route the line carries] */
const ROUTES: readonly (readonly [string, string])[] = [
  ['/kowalski', 'unmatched'],
  ['/accounts/42', 'unmatched'],
  ['/accounts/:id', '/accounts/:id'],
];

const INHERITED_KEYS = ['toString', '__proto__', 'constructor', 'hasOwnProperty', 'valueOf'];

describe('closed logger contexts (post5c F1)', () => {
  it.each(CONTEXTS)('positional context %s is written as %s', (context, expected) => {
    const line = lineOf((logger) => logger.error('x', context));

    expect(line['context']).toBe(expected);
    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
  });

  it.each(CONTEXTS)('a context field %s is written as %s', (context, expected) => {
    const line = lineOf((logger) => logger.log({ event: 'api_listening', context }));

    expect(line['context']).toBe(expected);
  });

  it('lists every class that opens a Logger in the sources', () => {
    const found = sourceFiles(join(__dirname, '../../..')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/new Logger\((\w+)\.name\)/g)].map((m) => m[1]),
    );

    expect(found.length).toBeGreaterThan(5);
    expect(found.filter((name) => name !== undefined && !LOG_CONTEXTS.has(name))).toEqual([]);
  });

  it('a Sentry event carries no context or tag value', () => {
    expect(
      sentryText({ tags: { context: FREE_TEXT }, contexts: { app: { name: FREE_TEXT } } }),
    ).not.toContain(FREE_TEXT);
  });
});

describe('closed routes (post5c F1)', () => {
  it.each(ROUTES)('route %s is written as %s', (route, expected) => {
    const line = lineOf((logger) => logger.log({ event: 'api_listening', route }));

    expect(line['route']).toBe(expected);
    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
  });

  it('a Sentry event carries no request url, query, headers, cookies or transaction', () => {
    const text = sentryText({
      request: {
        url: `https://x.test/${FREE_TEXT}?name=${FREE_TEXT}`,
        query_string: `name=${FREE_TEXT}`,
        headers: { referer: FREE_TEXT },
        cookies: { name: FREE_TEXT },
      },
      transaction: `GET /${FREE_TEXT}`,
      breadcrumbs: [{ message: FREE_TEXT, data: { url: `/${FREE_TEXT}` } }],
    });

    expect(text).not.toContain(FREE_TEXT);
  });
});

describe('own keys only (post5c F2)', () => {
  it.each(INHERITED_KEYS)('key %s with free text is never logged', (key) => {
    const input: unknown = JSON.parse(`{"event":"api_listening","${key}":"${FREE_TEXT}"}`);
    const line = lineOf((logger) => logger.log(input));

    expect(JSON.stringify(line)).not.toContain(FREE_TEXT);
    expect(Object.hasOwn(line, key)).toBe(false);
  });

  it.each(INHERITED_KEYS)('key %s with free text is never in a Sentry event', (key) => {
    const text = sentryText({
      tags: JSON.parse(`{"${key}":"${FREE_TEXT}"}`),
      extra: JSON.parse(`{"${key}":"${FREE_TEXT}"}`),
    });

    expect(text).not.toContain(FREE_TEXT);
  });
});
