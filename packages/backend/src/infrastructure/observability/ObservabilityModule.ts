import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/AppConfig.js';
import { QueueModule } from '../queue/queue.module.js';
import { getSharedQueueConnection } from '../queue/redis-connection.js';
import { NestAlertLog } from './NestAlertLog.js';
import { RedisOpsMetrics } from './RedisOpsMetrics.js';

export const OPS_METRICS = Symbol('OPS_METRICS');
export const ALERT_LOG = Symbol('ALERT_LOG');

/**
 * Operational counters and alerts (OPS-001), for the API and the worker. The counters use the
 * context's shared queue connection (QueueModule holds and closes it): no extra Redis
 * connection on the 25 MB instance.
 */
@Module({
  imports: [QueueModule],
  providers: [
    {
      provide: OPS_METRICS,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new RedisOpsMetrics(getSharedQueueConnection(config.redisUrl, config.role)),
    },
    { provide: ALERT_LOG, useFactory: () => new NestAlertLog() },
  ],
  exports: [OPS_METRICS, ALERT_LOG],
})
export class ObservabilityModule {}
