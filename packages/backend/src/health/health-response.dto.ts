import { ApiProperty } from '@nestjs/swagger';
import type { HealthStatus, ReadinessStatus } from './health.service';

export class HealthStatusDto {
  @ApiProperty({ type: String, enum: ['ok'], example: 'ok' })
  status!: 'ok';

  @ApiProperty({ type: String, example: '2024-06-15T10:00:00.000Z' })
  ts!: string;
}

export function toHealthStatusDto(health: HealthStatus): HealthStatusDto {
  return { status: health.status, ts: health.ts };
}

export class ReadinessChecksDto {
  @ApiProperty({ type: String, enum: ['ok', 'down'], example: 'ok' })
  database!: 'ok' | 'down';

  @ApiProperty({ type: String, enum: ['ok', 'down'], example: 'ok' })
  redis!: 'ok' | 'down';

  @ApiProperty({
    type: String,
    enum: ['ok', 'down', 'disabled'],
    example: 'ok',
    description: '`disabled`: this process runs no embedded worker (START_WORKER is not true).',
  })
  worker!: 'ok' | 'down' | 'disabled';
}

export class ReadinessStatusDto {
  @ApiProperty({ type: String, enum: ['ok', 'unavailable'], example: 'ok' })
  status!: 'ok' | 'unavailable';

  @ApiProperty({ type: String, example: '2024-06-15T10:00:00.000Z' })
  ts!: string;

  @ApiProperty({ type: ReadinessChecksDto })
  checks!: ReadinessChecksDto;
}

export function toReadinessStatusDto(readiness: ReadinessStatus): ReadinessStatusDto {
  return {
    status: readiness.status,
    ts: readiness.ts,
    checks: {
      database: readiness.checks.database,
      redis: readiness.checks.redis,
      worker: readiness.checks.worker,
    },
  };
}

export class OpsMetricsDto {
  @ApiProperty({ type: String, example: '2024-06-15T10:00:00.000Z' })
  ts!: string;

  @ApiProperty({
    type: Object,
    additionalProperties: { type: 'number' },
    example: { 'sync_runs.enable_banking.ok': 12, 'email_sends.failed': 1 },
  })
  counters!: Record<string, number>;
}
