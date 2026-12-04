import type { OpsMetrics, OpsOutcome } from '../../domain/observability/ports.js';

/** Records each counter increment by its name, in call order. */
export class RecordingOpsMetrics implements OpsMetrics {
  readonly increments: string[] = [];

  syncRun(provider: string, outcome: OpsOutcome): void {
    this.increments.push(`sync_runs.${provider}.${outcome}`);
  }

  emailSend(outcome: OpsOutcome): void {
    this.increments.push(`email_sends.${outcome}`);
  }

  jobRetry(queue: string): void {
    this.increments.push(`job_retries.${queue}`);
  }
}
