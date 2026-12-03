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

function turnOfEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve));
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
 * hook is logged and the others still run.
 *
 * Providers are built concurrently, so some are still being built when the start fails. They
 * are not abandoned and not waited for: a continuation is attached to each pending provider,
 * and whenever it finishes (after one turn, after minutes) its instance is disposed, exactly
 * once. A pending provider that fails produced nothing and needs no disposal.
 */
export class FailedContextDisposal {
  private readonly disposed = new WeakSet<object>();
  private readonly watched = new WeakSet<Promise<unknown>>();

  constructor(
    private readonly modules: ModulesContainer,
    private readonly logError: (message: string, error: unknown) => void,
  ) {}

  /** Disposes what is built now, in dependants-first order, and watches what is still pending. */
  async disposeBuilt(): Promise<void> {
    const instances = this.claimBuilt();
    for (const hook of SHUTDOWN_HOOKS) {
      for (const instance of instances) {
        await callHook(instance, hook, this.logError);
      }
    }
  }

  /** Called when a watched provider settled: disposes it (and anything new that is pending). */
  private async onSettled(): Promise<void> {
    const instances = this.claimBuilt();
    for (const instance of instances) {
      for (const hook of SHUTDOWN_HOOKS) {
        await callHook(instance, hook, this.logError);
      }
    }
  }

  /** Marks built, not yet disposed instances as disposed and returns them; watches pending ones. */
  private claimBuilt(): object[] {
    const claimed = new Set<object>();
    for (const moduleRef of this.modules.values()) {
      for (const wrapper of moduleRef.providers.values()) {
        const host = wrapper.getInstanceByContextId(STATIC_CONTEXT);
        if (host.isResolved === true) {
          if (typeof host.instance === 'object' && host.instance !== null) {
            claimed.add(host.instance);
          }
        } else if (host.isPending === true && host.donePromise !== undefined) {
          this.watch(host.donePromise);
        }
      }
    }
    const fresh = [...claimed].filter((instance) => !this.disposed.has(instance));
    for (const instance of fresh) {
      this.disposed.add(instance);
    }

    // Modules load dependencies first, so the reverse order shuts dependants down first.
    return fresh.reverse();
  }

  private watch(promise: Promise<unknown>): void {
    if (this.watched.has(promise)) {
      return;
    }
    this.watched.add(promise);
    promise
      .then(() => this.onSettled())
      .catch((error: unknown) =>
        this.logError('Disposing a late provider of a failed start failed', error),
      );
  }
}

/** Waits one turn so providers that settle in the same pass as the failure are seen as built. */
export async function disposeFailedContext(
  holder: BootingContextModules,
  logError: (message: string, error: unknown) => void,
): Promise<void> {
  await turnOfEventLoop();
  const modules = holder.captured;
  if (modules === null) {
    return;
  }
  await new FailedContextDisposal(modules, logError).disposeBuilt();
}
