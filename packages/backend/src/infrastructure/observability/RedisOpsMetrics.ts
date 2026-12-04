import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { OpsMetrics, OpsMetricsReader, OpsOutcome } from '../../domain/observability/ports.js';
import { errorKind } from './log-fields.js';

export const OPS_COUNTERS_KEY = 'ops:counters';
const SAFE_LABEL = /[^a-z0-9_-]/gi;

/**
 * Counters in one Redis hash, so the API can read what the worker counted (embedded or a
 * separate process) and a restart does not zero them. An increment is fire-and-forget: a
 * Redis outage costs a count, never the job.
 */
export class RedisOpsMetrics implements OpsMetrics, OpsMetricsReader {
  private readonly logger = new Logger(RedisOpsMetrics.name);
  private readonly onFailure: (err: unknown) => void;

  constructor(private readonly redis: Pick<Redis, 'hincrby' | 'hgetall'>) {
    this.onFailure = this.reportFailure.bind(this);
  }

  syncRun(provider: string, outcome: OpsOutcome): void {
    this.increment(`sync_runs.${this.label(provider)}.${outcome}`);
  }

  emailSend(outcome: OpsOutcome): void {
    this.increment(`email_sends.${outcome}`);
  }

  jobRetry(queue: string): void {
    this.increment(`job_retries.${this.label(queue)}`);
  }

  async snapshot(): Promise<Record<string, number>> {
    const raw = await this.redis.hgetall(OPS_COUNTERS_KEY);
    const counters: Record<string, number> = {};
    for (const name of Object.keys(raw).sort()) {
      counters[name] = Number(raw[name]);
    }

    return counters;
  }

  private increment(counter: string): void {
    try {
      this.redis.hincrby(OPS_COUNTERS_KEY, counter, 1).catch(this.onFailure);
    } catch (err) {
      this.onFailure(err);
    }
  }

  private reportFailure(err: unknown): void {
    this.logger.warn({ event: 'ops_counter_not_written', errType: errorKind(err) });
  }

  private label(value: string): string {
    return value.replace(SAFE_LABEL, '_');
  }
}
