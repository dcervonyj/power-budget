import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Module } from '@nestjs/common';
import { createWorkerBoot } from '../embedded-worker.js';

/** Stands in for a queue worker or connection: open from construction until a shutdown hook. */
class Resource {
  static readonly built: Resource[] = [];
  readonly hooks: string[] = [];

  constructor(readonly name: string) {
    Resource.built.push(this);
  }

  onModuleDestroy(): void {
    this.hooks.push('onModuleDestroy');
  }

  onApplicationShutdown(): void {
    this.hooks.push('onApplicationShutdown');
  }
}

function openAfter(name: string, delayMs: number): Promise<Resource> {
  return new Promise((resolve) => setTimeout(() => resolve(new Resource(name)), delayMs));
}

/** One provider fails at once; others settle after one turn, after 31 s, or reject after 5 s. */
@Module({
  providers: [
    {
      provide: 'FAILS_AT_ONCE',
      useFactory: (): never => {
        throw new Error('queue worker could not be built');
      },
    },
    { provide: 'AFTER_A_TURN', useFactory: () => openAfter('after a turn', 1) },
    { provide: 'AFTER_31_S', useFactory: () => openAfter('after 31 s', 31_000) },
    {
      provide: 'DEPENDANT_OF_31_S',
      useFactory: () => new Resource('dependant of 31 s'),
      inject: ['AFTER_31_S'],
    },
    {
      provide: 'REJECTS_LATE',
      useFactory: () =>
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error('late failure')), 5_000),
        ),
    },
  ],
})
class LateProvidersModule {}

const HOOKS_ONCE = ['onModuleDestroy', 'onApplicationShutdown'];

async function failBoot(): Promise<void> {
  const boot = createWorkerBoot(
    async () => LateProvidersModule,
    () => undefined,
  );
  await expect(boot.boot()).rejects.toThrow('queue worker could not be built');
}

describe('disposal of a failed start with providers still being built (review F3, F4)', () => {
  beforeEach(() => {
    Resource.built.length = 0;
    vi.useFakeTimers({ toFake: ['setTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('disposes a provider that finishes after one turn, exactly once', async () => {
    await failBoot();
    await vi.advanceTimersByTimeAsync(1);

    expect(Resource.built.map((resource) => resource.name)).toEqual(['after a turn']);
    expect(Resource.built[0]?.hooks).toEqual(HOOKS_ONCE);
  });

  it('disposes providers that finish after more than 30 s, exactly once each', async () => {
    await failBoot();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(Resource.built.map((resource) => resource.name).sort()).toEqual([
      'after 31 s',
      'after a turn',
      'dependant of 31 s',
    ]);
    expect(Resource.built.map((resource) => resource.hooks)).toEqual(
      Resource.built.map(() => HOOKS_ONCE),
    );
  });

  it('a retry builds fresh providers and disposes those as well, none twice', async () => {
    await failBoot();
    await failBoot();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(Resource.built).toHaveLength(6);
    expect(new Set(Resource.built).size).toBe(6);
    expect(Resource.built.map((resource) => resource.hooks)).toEqual(
      Resource.built.map(() => HOOKS_ONCE),
    );
  });

  it('a provider that rejects late produces nothing to dispose and breaks nothing', async () => {
    await failBoot();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(Resource.built.map((resource) => resource.name)).not.toContain('late failure');
  });
});
