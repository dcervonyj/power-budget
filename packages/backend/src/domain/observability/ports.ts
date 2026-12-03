export type OpsOutcome = 'ok' | 'failed';

/**
 * Operational counters (OPS-001): sync runs per provider, email sends and job retries.
 * Counting never throws and never delays the work it counts.
 */
export interface OpsMetrics {
  syncRun(provider: string, outcome: OpsOutcome): void;
  emailSend(outcome: OpsOutcome): void;
  /** One retry attempt of a queue job (an attempt after the first). */
  jobRetry(queue: string): void;
}

/** For a processor built without counters (tests of other behaviour). Production wires the real ones. */
export const NO_OPS_METRICS: OpsMetrics = {
  syncRun: () => undefined,
  emailSend: () => undefined,
  jobRetry: () => undefined,
};

export interface OpsMetricsReader {
  /** Every counter by name, e.g. `sync_runs.enable_banking.ok`. */
  snapshot(): Promise<Record<string, number>>;
}

export type AlertFieldValue = string | number | boolean | null;

/** An operator alert: one structured log event at error level. Only allow-listed fields are written. */
export interface AlertLog {
  alert(event: string, fields: Readonly<Record<string, AlertFieldValue>>): void;
}
