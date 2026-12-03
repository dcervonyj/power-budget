import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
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
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get('/health')
  @ApiOperation({ summary: 'Liveness check' })
  @ApiResponse({ status: 200, description: 'Service is up', type: HealthStatusDto })
  health(): HealthStatusDto {
    return toHealthStatusDto(this.healthService.check());
  }

  @Get('/health/ready')
  @ApiOperation({
    summary: 'Readiness check: database, Redis and the embedded worker',
    description: 'The URL an uptime monitor should watch. 503 when any dependency is down.',
  })
  @ApiResponse({ status: 200, description: 'Every dependency is up', type: ReadinessStatusDto })
  @ApiResponse({ status: 503, description: 'A dependency is down', type: ReadinessStatusDto })
  async ready(@Res({ passthrough: true }) reply: FastifyReply): Promise<ReadinessStatusDto> {
    const readiness = await this.healthService.ready();
    void reply.status(readiness.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    void reply.header('Cache-Control', 'no-store');

    return toReadinessStatusDto(readiness);
  }
}
