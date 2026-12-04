import type { LoggerService } from '@nestjs/common';
import type { AppConfig } from '../config/AppConfig.js';
import type { EmbeddedWorkerStatus } from '../health/EmbeddedWorkerStatus.js';
import { startEmbeddedWorker, type EmbeddedWorkerDeps } from './embedded-worker.js';

export type ApiBootstrapConfig = Pick<AppConfig, 'port' | 'startWorker'>;

/** The part of the Nest app the start sequence needs: the only way the API opens its port. */
export interface ListeningApp {
  listen(port: number, host: string): Promise<unknown>;
  /** What the readiness check reads about the embedded worker. */
  readonly workerStatus: EmbeddedWorkerStatus;
}

export interface ApiBootstrapDeps<
  C extends ApiBootstrapConfig = ApiBootstrapConfig,
  L extends LoggerService = LoggerService,
> {
  /** Fails fast on a missing/invalid variable. */
  readonly loadConfig: () => C;
  /** Sentry first, then the process logger (one JSON line per event). */
  readonly initObservability: (config: C) => L;
  readonly createApp: (config: C, logger: L) => Promise<ListeningApp>;
  readonly workerDeps: (logger: L) => EmbeddedWorkerDeps;
}

/**
 * The API boot sequence (main.ts only calls this). Readiness reads `starting` (START_WORKER=true)
 * or `disabled` BEFORE the port accepts a request, so a probe in the boot gap never gets a 200
 * from a process whose worker is not up; then the embedded worker boots (ADR-002 free-tier
 * topology; standalone worker deployments use dist/src/worker.main.js). Returns whether a worker
 * was started.
 */
export async function bootstrapApi<C extends ApiBootstrapConfig, L extends LoggerService>(
  deps: ApiBootstrapDeps<C, L>,
): Promise<boolean> {
  const config = deps.loadConfig();
  const logger = deps.initObservability(config);
  const app = await deps.createApp(config, logger);
  const workerDeps = deps.workerDeps(logger);

  app.workerStatus.set(config.startWorker ? 'starting' : 'disabled');
  await app.listen(config.port, '0.0.0.0');
  logger.log({ event: 'api_listening', port: config.port }, 'Bootstrap');

  return startEmbeddedWorker(config, app.workerStatus, workerDeps);
}
