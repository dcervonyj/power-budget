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

function waitForPendingProviders(): Promise<void> {
  // Providers are built concurrently: the rejection that failed the boot can arrive before
  // the capture provider (and other synchronous providers) of the same pass has settled.
  return new Promise<void>((resolve) => setImmediate(resolve));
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
 * hook is logged and the others still run. A provider whose asynchronous factory settles
 * only after the start has failed is not covered.
 */
export async function disposeFailedContext(
  holder: BootingContextModules,
  logError: (message: string, error: unknown) => void,
): Promise<void> {
  await waitForPendingProviders();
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
