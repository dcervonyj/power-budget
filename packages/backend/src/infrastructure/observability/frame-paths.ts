import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Where a stack frame may point: the app's own `src`/`dist/src` tree, `node_modules`, `node:` builtins. */
const APP_ROOT = resolve(__dirname, '../..');
const PATH_TAIL = /^[\w@.+/-]+$/;

/**
 * A path a frame may carry: under a known root, only safe characters (no space, so no sentence),
 * no `..`, and a file that exists on disk. Anything else is not logged. The result is relative to its root.
 */
export function safeFramePath(raw: string): string | undefined {
  const path = raw.replace(/^file:\/\//, '');
  const modules = path.lastIndexOf('/node_modules/');
  const tail = tailUnderRoot(path, modules);
  const safe =
    tail !== undefined &&
    PATH_TAIL.test(tail) &&
    !tail.includes('..') &&
    (path.startsWith('node:') || fileExists(path));

  return safe ? tail : undefined;
}

const FILE_EXISTS = new Map<string, boolean>();

/** A description shaped like a path is never a real file; the answer is cached per path. */
function fileExists(path: string): boolean {
  const known = FILE_EXISTS.get(path);
  if (known !== undefined) {
    return known;
  }
  const exists = existsSync(path);
  FILE_EXISTS.set(path, exists);

  return exists;
}

function tailUnderRoot(path: string, modulesAt: number): string | undefined {
  if (path.startsWith('node:')) {
    return path;
  }
  if (modulesAt >= 0) {
    return `node_modules/${path.slice(modulesAt + '/node_modules/'.length)}`;
  }

  return path.startsWith(`${APP_ROOT}/`) ? `app/${path.slice(APP_ROOT.length + 1)}` : undefined;
}
