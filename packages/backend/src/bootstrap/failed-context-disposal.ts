import type { DynamicModule, Type } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { STATIC_CONTEXT } from '@nestjs/core/injector/constants.js';

/**
 * Nest returns no handle for a context whose start failed, so nothing can call close() on it.
 * This keeps a reference to the modules of a context while it boots; when the boot fails,
 * the providers that were already built are shut down through their own lifecycle hooks.
 */
export class BootingContextModules {
  private modules: ModulesContainer | null = null;

  capture(modules: ModulesContainer): true {
    this.modules = modules;

    return true;
  }

  get captured(): ModulesContainer | null {
    return this.modules;
  }
}

const SHUTDOWN_HOOKS = [
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
] as const;

type ShutdownHook = (typeof SHUTDOWN_HOOKS)[number];

const BOOTING_CONTEXT_MODULES = Symbol('BOOTING_CONTEXT_MODULES');

class BootingContextHostModule {}

/** Wraps `root` in a module whose only provider hands the context's modules to `holder`. */
export function withCapturedModules(
  root: Type<unknown>,
  holder: BootingContextModules,
): DynamicModule {
  return {
    module: BootingContextHostModule,
    imports: [root],
    providers: [
      {
        provide: BOOTING_CONTEXT_MODULES,
        useFactory: (modules: ModulesContainer): true => holder.capture(modules),
        inject: [ModulesContainer],
      },
    ],
  };
}

/** Upper bound for waiting on providers still being built; a hung factory must not block the retry. */
export const PENDING_PROVIDERS_TIMEOUT_MS = 30_000;

function pendingProviders(modules: ModulesContainer): Promise<unknown>[] {
  const pending: Promise<unknown>[] = [];
  for (const moduleRef of modules.values()) {
    for (const wrapper of moduleRef.providers.values()) {
      const host = wrapper.getInstanceByContextId(STATIC_CONTEXT);
      // Nest never clears isPending; a finished provider is isResolved, a failed one is dropped.
      if (host.isPending === true && host.isResolved !== true && host.donePromise !== undefined) {
        pending.push(host.donePromise);
      }
    }
  }

  return pending;
}

function turnOfEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

async function settledWithin(promises: Promise<unknown>[], timeoutMs: number): Promise<boolean> {
  const timer = { handle: undefined as NodeJS.Timeout | undefined };
  const timedOut = new Promise<boolean>((resolve) => {
    timer.handle = setTimeout(() => resolve(false), timeoutMs);
  });
  const settled = Promise.allSettled(promises).then(() => true);
  try {
    return await Promise.race([settled, timedOut]);
  } finally {
    clearTimeout(timer.handle);
  }
}

/**
 * Providers are built concurrently: the rejection that failed the boot can arrive while
 * other providers (async factories, and providers that depend on them) are still being built
 * and will be built after the failure. Wait until none is pending, so each of them is
 * disposed too. A pending provider that rejects is not built and needs no disposal.
 */
async function waitForPendingProviders(modules: ModulesContainer | null): Promise<void> {
  const deadline = Date.now() + PENDING_PROVIDERS_TIMEOUT_MS;
  await turnOfEventLoop();
  if (modules === null) {
    return;
  }
  let pending = pendingProviders(modules);
  while (pending.length > 0) {
    const settled = await settledWithin(pending, Math.max(deadline - Date.now(), 0));
    if (!settled) {
      return;
    }
    await turnOfEventLoop();
    pending = pendingProviders(modules);
  }
}

/** Only instances Nest finished building: an unresolved provider is a bare prototype. */
function resolvedInstances(modules: ModulesContainer): unknown[] {
  const instances = new Set<unknown>();
  for (const moduleRef of modules.values()) {
    for (const wrapper of moduleRef.providers.values()) {
      const host = wrapper.getInstanceByContextId(STATIC_CONTEXT);
      if (host.isResolved === true && typeof host.instance === 'object' && host.instance !== null) {
        instances.add(host.instance);
      }
    }
  }

  // Modules load dependencies first, so the reverse order shuts dependants down first.
  return [...instances].reverse();
}

async function callHook(
  instance: object,
  hook: ShutdownHook,
  logError: (message: string, error: unknown) => void,
): Promise<void> {
  const method: unknown = Reflect.get(instance, hook);
  if (typeof method !== 'function') {
    return;
  }
  try {
    await Reflect.apply(method, instance, []);
  } catch (error) {
    logError(
      `${hook} of ${instance.constructor.name} failed while disposing a failed start`,
      error,
    );
  }
}

/**
 * Shuts down what a failed context start left behind (queue workers, queues, crons, their
 * connections), so a retry does not add a second set next to it. Never rejects: a failing
 * hook is logged and the others still run. Providers still being built when the start
 * failed are awaited first (up to PENDING_PROVIDERS_TIMEOUT_MS).
 */
export async function disposeFailedContext(
  holder: BootingContextModules,
  logError: (message: string, error: unknown) => void,
): Promise<void> {
  await waitForPendingProviders(holder.captured);
  const modules = holder.captured;
  if (modules === null) {
    return;
  }
  const instances = resolvedInstances(modules);
  for (const hook of SHUTDOWN_HOOKS) {
    for (const instance of instances) {
      if (typeof instance === 'object' && instance !== null) {
        await callHook(instance, hook, logError);
      }
    }
  }
}
