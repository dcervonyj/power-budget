import { Logger } from '@nestjs/common';
import type { EmbeddedWorkerState } from './EmbeddedWorkerStatus.js';

export interface HealthStatus {
  status: 'ok';
  ts: string;
}

export type DependencyStatus = 'ok' | 'down';
export type WorkerStatus = DependencyStatus | 'disabled';

export interface ReadinessStatus {
  readonly status: 'ok' | 'unavailable';
  readonly ts: string;
  readonly checks: {
    readonly database: DependencyStatus;
    readonly redis: DependencyStatus;
    readonly worker: WorkerStatus;
  };
}

/** What readiness asks each dependency; a probe rejects (or the worker is not running) when it is down. */
export interface ReadinessProbes {
  readonly database: () => Promise<unknown>;
  readonly redis: () => Promise<unknown>;
  readonly worker: () => WorkerSnapshot;
}

/** The embedded worker as readiness reads it: its state, and whether its queue workers still run. */
export interface WorkerSnapshot {
  readonly state: EmbeddedWorkerState;
  readonly workersRunning: boolean;
}

export const READINESS_PROBE_TIMEOUT_MS = 2000;

export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly probes: ReadinessProbes,
    private readonly probeTimeoutMs: number = READINESS_PROBE_TIMEOUT_MS,
  ) {}

  /** Liveness: the process answers. Touches no dependency, so it stays cheap and never flaps. */
  check(): HealthStatus {
    return {
      status: 'ok',
      ts: new Date().toISOString(),
    };
  }

  /**
   * Readiness (OPS-001): Postgres answers a query, Redis answers PING and the embedded worker
   * (when this process runs one) is up. Each probe is bounded, so a hung dependency reads as
   * down instead of hanging the monitor. The reason goes to the log, never to the response.
   */
  async ready(): Promise<ReadinessStatus> {
    const [database, redis] = await Promise.all([
      this.probe('database', this.probes.database),
      this.probe('redis', this.probes.redis),
    ]);
    const worker = this.workerStatus();
    const ok = database === 'ok' && redis === 'ok' && worker !== 'down';

    return {
      status: ok ? 'ok' : 'unavailable',
      ts: new Date().toISOString(),
      checks: { database, redis, worker },
    };
  }

  private async probe(check: string, ask: () => Promise<unknown>): Promise<DependencyStatus> {
    const timer: { handle?: NodeJS.Timeout } = {};
    const timeoutError = new Error('probe timeout');
    const timeout = new Promise<never>((_resolve, reject) => {
      timer.handle = setTimeout(() => reject(timeoutError), this.probeTimeoutMs);
    });
    try {
      await Promise.race([ask(), timeout]);

      return 'ok';
    } catch (err) {
      this.reportDown(check, err === timeoutError ? 'probe_timeout' : 'check_failed');

      return 'down';
    } finally {
      clearTimeout(timer.handle);
    }
  }

  private workerStatus(): WorkerStatus {
    const snapshot = this.probes.worker();
    switch (snapshot.state) {
      case 'disabled':
        return 'disabled';
      case 'starting':
        this.reportDown('worker', 'worker_starting');

        return 'down';
      case 'failed':
        this.reportDown('worker', 'worker_failed');

        return 'down';
      case 'running':
        if (snapshot.workersRunning) {
          return 'ok';
        }
        this.reportDown('worker', 'worker_stopped');

        return 'down';
      default: {
        const unreachable: never = snapshot.state;
        throw new Error(`Unknown worker state ${JSON.stringify(unreachable)}`);
      }
    }
  }

  private reportDown(check: string, reason: string): void {
    this.logger.warn({ event: 'readiness_check_failed', check, reason });
  }
}
