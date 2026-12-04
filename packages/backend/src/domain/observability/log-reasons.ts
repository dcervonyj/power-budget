/**
 * Closed set of `reason` / `check` codes a log line may carry (OPS-001). Any other value is
 * logged as `other`: no free text (an error message, a description, a name) can come through,
 * whatever its shape. A new code is a deliberate entry here.
 */
export const LOG_REASON_CODES: ReadonlySet<string> = new Set([
  'recipient_not_found',
  'email_bouncing',
  'send_failed',
  'check_failed',
  'probe_timeout',
  'worker_starting',
  'worker_failed',
  'worker_stopped',
]);

export const LOG_CHECK_CODES: ReadonlySet<string> = new Set(['database', 'redis', 'worker']);

export const OTHER_CODE = 'other';

export function reasonCode(value: string): string {
  return LOG_REASON_CODES.has(value) ? value : OTHER_CODE;
}

export function checkCode(value: string): string {
  return LOG_CHECK_CODES.has(value) ? value : OTHER_CODE;
}
