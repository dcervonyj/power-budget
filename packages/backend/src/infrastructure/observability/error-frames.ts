import { safeFramePath } from './frame-paths.js';

/**
 * Stack frames are read from V8's structured call sites, never parsed out of `error.stack`: the
 * stack text starts with the error's message, so a message shaped like a frame
 * (`x\n    at /real/app/file.js:98765:4321`) would be indistinguishable from a real frame.
 */
export interface ErrorFrame {
  readonly filename: string;
  readonly lineno: number;
  readonly colno: number;
}

const FRAMES = Symbol.for('power-budget.errorFrames');
const INSTALLED = Symbol.for('power-budget.errorFramesInstalled');
const previousPrepare = Error.prepareStackTrace;

/**
 * Chains `Error.prepareStackTrace`: the previous formatter (source maps) still builds the text;
 * the safe `path:line:col` of each call site is stored on the error under a symbol. Idempotent.
 */
export function installErrorFrames(): void {
  if (Reflect.has(Error, INSTALLED)) {
    return;
  }
  Reflect.set(Error, INSTALLED, true);
  Error.prepareStackTrace = prepareWithFrames;
}

/** The error's own frames, oldest call last (V8 order). None when the error was never formatted by V8. */
export function errorFrames(err: Error): readonly ErrorFrame[] {
  // V8 formats the stack on first access: touching it runs prepareWithFrames.
  void err.stack;
  const frames: unknown = Reflect.get(err, FRAMES);

  return Array.isArray(frames) ? frames.filter(isErrorFrame) : [];
}

function prepareWithFrames(err: Error, sites: NodeJS.CallSite[]): unknown {
  Object.defineProperty(err, FRAMES, {
    value: sites.flatMap(frameOf),
    enumerable: false,
    configurable: true,
  });

  return previousPrepare === undefined ? defaultStack(err, sites) : previousPrepare(err, sites);
}

function defaultStack(err: Error, sites: NodeJS.CallSite[]): string {
  return [String(err), ...sites.map(siteText)].join('\n    at ');
}

function siteText(site: NodeJS.CallSite): string {
  return site.toString();
}

function frameOf(site: NodeJS.CallSite): ErrorFrame[] {
  const raw = site.getFileName();
  const path = raw === null || raw === undefined ? undefined : safeFramePath(raw);
  const lineno = site.getLineNumber();
  const colno = site.getColumnNumber();
  if (path === undefined || lineno === null || colno === null) {
    return [];
  }

  return [{ filename: path, lineno, colno }];
}

function isErrorFrame(value: unknown): value is ErrorFrame {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'filename') === 'string' &&
    typeof Reflect.get(value, 'lineno') === 'number' &&
    typeof Reflect.get(value, 'colno') === 'number'
  );
}

installErrorFrames();
