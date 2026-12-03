import { Logger } from '@nestjs/common';
import type { AlertFieldValue, AlertLog } from '../../domain/observability/ports.js';

/** Alerts as error-level log events: `{ level: 'error', msg: <event>, event, ...fields }`. */
export class NestAlertLog implements AlertLog {
  private readonly logger = new Logger('Alert');

  alert(event: string, fields: Readonly<Record<string, AlertFieldValue>>): void {
    this.logger.error({ ...fields, event });
  }
}
