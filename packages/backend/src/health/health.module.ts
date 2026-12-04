import { Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { APP_CONFIG, type AppConfig } from '../config/AppConfig.js';
import { DatabaseModule, DRIZZLE_DB } from '../infrastructure/database/database.module.js';
import { ObservabilityModule } from '../infrastructure/observability/ObservabilityModule.js';
import { getSharedQueueConnection } from '../infrastructure/queue/redis-connection.js';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { EmbeddedWorkerStatus } from './EmbeddedWorkerStatus';
import { MetricsController } from './metrics.controller';

@Module({
  imports: [DatabaseModule, ObservabilityModule],
  controllers: [HealthController, MetricsController],
  providers: [
    {
      provide: HealthService,
      inject: [DRIZZLE_DB, APP_CONFIG, EmbeddedWorkerStatus],
      useFactory: (db: NodePgDatabase, config: AppConfig, status: EmbeddedWorkerStatus) =>
        new HealthService({
          database: () => db.execute(sql`select 1`),
          // The API's queue connection: bounded retries, so PING fails fast when Redis is away.
          redis: () => getSharedQueueConnection(config.redisUrl, config.role).ping(),
          worker: () => ({ state: status.state, workersRunning: status.workersRunning }),
        }),
    },
    EmbeddedWorkerStatus,
  ],
  exports: [EmbeddedWorkerStatus],
})
export class HealthModule {}
