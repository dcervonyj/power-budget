import { Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { APP_CONFIG, type AppConfig } from '../config/AppConfig.js';
import { DatabaseModule, DRIZZLE_DB } from '../infrastructure/database/database.module.js';
import { ObservabilityModule } from '../infrastructure/observability/ObservabilityModule.js';
import { embeddedWorkerState } from '../infrastructure/observability/worker-status.js';
import { getSharedQueueConnection } from '../infrastructure/queue/redis-connection.js';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { MetricsController } from './metrics.controller';

@Module({
  imports: [DatabaseModule, ObservabilityModule],
  controllers: [HealthController, MetricsController],
  providers: [
    {
      provide: HealthService,
      inject: [DRIZZLE_DB, APP_CONFIG],
      useFactory: (db: NodePgDatabase, config: AppConfig) =>
        new HealthService({
          database: () => db.execute(sql`select 1`),
          // The API's queue connection: bounded retries, so PING fails fast when Redis is away.
          redis: () => getSharedQueueConnection(config.redisUrl, config.role).ping(),
          worker: embeddedWorkerState,
        }),
    },
  ],
})
export class HealthModule {}
