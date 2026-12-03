import { createHash, timingSafeEqual } from 'node:crypto';
import {
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { APP_CONFIG, type AppConfig } from '../config/AppConfig.js';
import type { OpsMetricsReader } from '../domain/observability/ports.js';
import { OPS_METRICS } from '../infrastructure/observability/ObservabilityModule.js';
import { OpsMetricsDto } from './health-response.dto';

const BEARER = /^Bearer (.+)$/;

/**
 * Operational counters for the operator (OPS-001). Not public: the caller presents
 * `Authorization: Bearer <METRICS_TOKEN>`. Without METRICS_TOKEN in the environment the
 * endpoint does not exist (404), so a deployment that never set it exposes nothing.
 */
@ApiTags('health')
@ApiBearerAuth()
@Controller()
export class MetricsController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: Pick<AppConfig, 'metricsToken'>,
    @Inject(OPS_METRICS) private readonly metrics: OpsMetricsReader,
  ) {}

  @Get('/internal/metrics')
  @ApiOperation({ summary: 'Operational counters (operator token required)' })
  @ApiResponse({ status: 200, description: 'Counters by name', type: OpsMetricsDto })
  @ApiResponse({ status: 401, description: 'Missing or wrong operator token' })
  @ApiResponse({ status: 404, description: 'Metrics are switched off (no METRICS_TOKEN)' })
  async read(@Headers('authorization') authorization: string | undefined): Promise<OpsMetricsDto> {
    const expected = this.config.metricsToken;
    if (expected === null) {
      throw new NotFoundException();
    }
    const presented = BEARER.exec(authorization ?? '')?.[1];
    if (presented === undefined || !this.sameToken(presented, expected)) {
      throw new UnauthorizedException();
    }

    return { ts: new Date().toISOString(), counters: await this.metrics.snapshot() };
  }

  /** Compared as digests: constant time, whatever the lengths. */
  private sameToken(presented: string, expected: string): boolean {
    return timingSafeEqual(this.digest(presented), this.digest(expected));
  }

  private digest(value: string): Buffer {
    return createHash('sha256').update(value).digest();
  }
}
