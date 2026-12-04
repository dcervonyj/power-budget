import { Injectable } from '@nestjs/common';

/**
 * `disabled`: this process runs no embedded worker (START_WORKER=false).
 * `failed`: the last start attempt failed; another one is scheduled.
 */
export type EmbeddedWorkerState = 'disabled' | 'starting' | 'running' | 'failed';

/** What the embedded worker (ADR-002: API + worker in one container) is doing; the readiness check reads it. */
@Injectable()
export class EmbeddedWorkerStatus {
  private current: EmbeddedWorkerState = 'disabled';
  private probe: (() => boolean) | null = null;

  get state(): EmbeddedWorkerState {
    return this.current;
  }

  /** Not ready while a requested worker is not consuming queues: jobs (emails, bank sync) wait. */
  get ready(): boolean {
    return this.current === 'disabled' || this.current === 'running';
  }

  /** Whether every queue worker of the running context still runs (OPS-001 readiness). */
  get workersRunning(): boolean {
    return this.probe === null || this.probe();
  }

  /** `probe` belongs to `running`: it asks the booted worker context whether its queue workers still run. */
  set(state: EmbeddedWorkerState, probe?: () => boolean): void {
    this.current = state;
    this.probe = state === 'running' && probe !== undefined ? probe : null;
  }
}
