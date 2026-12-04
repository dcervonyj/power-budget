import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { EmbeddedWorkerStatus } from './EmbeddedWorkerStatus';

@Module({
  controllers: [HealthController],
  providers: [HealthService, EmbeddedWorkerStatus],
  exports: [EmbeddedWorkerStatus],
})
export class HealthModule {}
