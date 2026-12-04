import { AsyncLocalStorage } from 'node:async_hooks';
import type { LoggerService } from '@nestjs/common';
import { pino, type DestinationStream, type Logger as PinoLogger } from 'pino';
import {
  FRAMEWORK_CONTEXTS,
  LOG_EVENTS,
  NEST_DYNAMIC_LINES,
  NEST_FRAMEWORK_EVENT,
  NEST_STATIC_MESSAGES,
  UNLISTED_MESSAGE,
} from '../../domain/observability/log-events.js';
import {
  allowedLogFields,
  errorCode,
  errorStackFrames,
  contextLabel,
  errorType,
  isLogContext,
} from './log-fields.js';

/** The line text when a stack accompanies the message: the message is then an error's free text. */
const UNHANDLED_ERROR_TEXT = 'unhandled_error';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
type WriteLevel = Exclude<LogLevel, 'silent'>;

interface RequestContext {
  readonly reqId: string;
}

/** The request a log line belongs to; set by the HTTP hooks (bootstrap/http-logging.ts). */
export const requestContext = new AsyncLocalStorage<RequestContext>();

export interface RootLoggerOptions {
  readonly level: LogLevel;
  /** `api` or `worker`; written on every line as `service`. */
  readonly role: string;
  /** Tests capture lines here; production writes to stdout. */
  readonly destination?: DestinationStream;
}

/**
 * One JSON line per event on stdout (OPS-001). Fastify and Nest share this instance. An
 * error object is reduced to its type and the stack frames: the message is free text
 * (it can hold a transaction description or a name) and is never logged.
 */
export function createRootLogger(options: RootLoggerOptions): PinoLogger {
  return pino(
    {
      level: options.level,
      base: { service: `power-budget-${options.role}` },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: levelLabel },
      serializers: { err: serializeError },
      mixin: requestFields,
    },
    options.destination,
  );
}

/**
 * Nest's logger on top of pino: `new Logger(Context).warn('text')` becomes a JSON line with
 * `context` and, inside a request, `reqId`. Text is scrubbed (log-fields.ts); an object
 * message keeps its allow-listed fields only, and its `event` is the line's message.
 */
export class PinoNestLogger implements LoggerService {
  /** `root` is public so the HTTP adapter shares the same pino instance. */
  constructor(readonly root: PinoLogger) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('trace', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', message, optionalParams);
  }

  /**
   * Nest appends the logger's context last; `error` may pass a stack before it, or instead of
   * it (no context given). A text that is not a short identifier is never a context: it is a
   * stack string, which is never logged (frames come only from Error objects, see
   * error-frames.ts), and the message becomes `unhandled_error`.
   */
  private write(level: WriteLevel, message: unknown, optionalParams: readonly unknown[]): void {
    const texts = optionalParams.filter(isText);
    const last = texts.at(-1);
    const context = last !== undefined && isLogContext(last) ? contextLabel(last) : undefined;
    const stackText = level === 'error' || level === 'fatal' ? texts.find(isNotContext) : undefined;
    const text = stackText === undefined ? this.textOf(message, context) : UNHANDLED_ERROR_TEXT;
    const fields = {
      ...(context === undefined ? {} : { context }),
      ...this.fieldsOf(message),
    };
    this.root[level](fields, text);
  }

  private fieldsOf(message: unknown): Record<string, unknown> {
    if (message instanceof Error) {
      return { err: message };
    }
    if (isRecord(message)) {
      const err = message['err'];

      const fields = allowedLogFields(message);
      const event = message['event'];

      return {
        ...fields,
        ...(typeof event === 'string' ? { event: this.textOf(message, undefined) } : {}),
        ...(err instanceof Error ? { err } : {}),
      };
    }

    return {};
  }

  /**
   * The message is logged only when it is a listed event, or a fixed Nest boot string under a
   * framework context (log-events.ts); a Nest boot line with a dynamic part is `nest_framework`;
   * any other message (`logger.error(user.name)`) is `unlisted_message`.
   */
  private textOf(message: unknown, context: string | undefined): string {
    if (message instanceof Error) {
      return errorType(message);
    }
    if (isRecord(message)) {
      const event = message['event'];

      return typeof event === 'string' && LOG_EVENTS.has(event) ? event : UNLISTED_MESSAGE;
    }
    const text = String(message);
    if (LOG_EVENTS.has(text)) {
      return text;
    }

    return context !== undefined && FRAMEWORK_CONTEXTS.has(context)
      ? this.frameworkText(text)
      : UNLISTED_MESSAGE;
  }

  /** A fixed Nest boot string as is; a boot line with a dynamic part as the event; else unlisted. */
  private frameworkText(text: string): string {
    if (NEST_STATIC_MESSAGES.has(text)) {
      return text;
    }

    return NEST_DYNAMIC_LINES.some((pattern) => pattern.test(text))
      ? NEST_FRAMEWORK_EVENT
      : UNLISTED_MESSAGE;
  }
}

function levelLabel(label: string): { level: string } {
  return { level: label };
}

function requestFields(): Record<string, string> {
  const context = requestContext.getStore();

  return context === undefined ? {} : { reqId: context.reqId };
}

function serializeError(err: unknown): Record<string, string> {
  if (!(err instanceof Error)) {
    return { errType: typeof err };
  }

  const code = errorCode(err);

  return {
    errType: errorType(err),
    ...(code === undefined ? {} : { errCode: code }),
    ...(err.stack === undefined ? {} : { stack: errorStackFrames(err) }),
  };
}

function isNotContext(text: string): boolean {
  return !isLogContext(text);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
