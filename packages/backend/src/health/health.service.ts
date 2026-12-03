import { Injectable } from '@nestjs/common';
import { EmbeddedWorkerStatus, type EmbeddedWorkerState } from './EmbeddedWorkerStatus';

export interface HealthStatus {
  status: 'ok';
  ts: string;
}

export interface ReadinessStatus {
  status: 'ready' | 'not_ready';
  worker: EmbeddedWorkerState;
  ts: string;
}

@Injectable()
export class HealthService {
  constructor(private readonly embeddedWorker: EmbeddedWorkerStatus) {}

  /** Liveness: cheap and always ok while the process answers; Render restarts on a failure here. */
  check(): HealthStatus {
    return {
      status: 'ok',
      ts: new Date().toISOString(),
    };
  }

  readiness(): ReadinessStatus {
    return {
      status: this.embeddedWorker.ready ? 'ready' : 'not_ready',
      worker: this.embeddedWorker.state,
      ts: new Date().toISOString(),
    };
  }
}
