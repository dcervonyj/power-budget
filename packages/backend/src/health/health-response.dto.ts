import { ApiProperty } from '@nestjs/swagger';
import type { EmbeddedWorkerState } from './EmbeddedWorkerStatus';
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

export class ReadinessStatusDto {
  @ApiProperty({ type: String, enum: ['ready', 'not_ready'], example: 'ready' })
  status!: 'ready' | 'not_ready';

  @ApiProperty({
    type: String,
    enum: ['disabled', 'starting', 'running', 'failed'],
    example: 'running',
    description: 'Embedded worker: disabled means this process runs none (START_WORKER=false).',
  })
  worker!: EmbeddedWorkerState;

  @ApiProperty({ type: String, example: '2024-06-15T10:00:00.000Z' })
  ts!: string;
}

export function toReadinessStatusDto(readiness: ReadinessStatus): ReadinessStatusDto {
  return { status: readiness.status, worker: readiness.worker, ts: readiness.ts };
}
