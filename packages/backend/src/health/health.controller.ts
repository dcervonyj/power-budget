import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { HealthService } from './health.service';
import {
  HealthStatusDto,
  ReadinessStatusDto,
  toHealthStatusDto,
  toReadinessStatusDto,
} from './health-response.dto';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get('/health')
  @ApiOperation({ summary: 'Liveness check' })
  @ApiResponse({ status: 200, description: 'Service is up', type: HealthStatusDto })
  health(): HealthStatusDto {
    return toHealthStatusDto(this.healthService.check());
  }

  @Get('/health/ready')
  @ApiOperation({ summary: 'Readiness check: 503 while the embedded worker is not running' })
  @ApiResponse({ status: 200, description: 'Ready', type: ReadinessStatusDto })
  @ApiResponse({ status: 503, description: 'Not ready', type: ReadinessStatusDto })
  ready(@Res({ passthrough: true }) reply: FastifyReply): ReadinessStatusDto {
    const readiness = this.healthService.readiness();
    if (readiness.status !== 'ready') {
      reply.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return toReadinessStatusDto(readiness);
  }
}
