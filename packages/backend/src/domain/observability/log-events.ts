/**
 * Closed set of log line messages (OPS-001). A message is free text the moment it is a string
 * built from data (an error message, a name, a description). Only an event named here, or a
 * Nest framework context's own text, is logged; any other message is logged as
 * `unlisted_message`. A new event is a deliberate entry here.
 */
export const LOG_EVENTS: ReadonlySet<string> = new Set([
  'api_listening',
  'worker_started',
  'embedded_worker_started',
  'embedded_worker_error',
  'readiness_check_failed',
  'unhandled_exception',
  'unhandled_error',
  'notification_dropped',
  'notification_failed',
  'household_export_pending',
  'household_purged',
  'household_purge_failed',
  'fx_provider_failed',
  'fx_ingested',
  'fx_ingest_failed',
  'bank_consent_expired',
  'bank_consent_ended',
  'bank_sync_skipped_locked',
  'bank_needs_attended_sync',
  'bank_rows_quarantined',
  'bank_row_quarantined',
  'bank_unattended_skipped',
  'bank_sync_legacy_payload',
  'bank_sync_enqueue_failed',
  'ops_counter_not_written',
  'queue_redis_error',
  'queue_close_failed',
  'outbox_dispatch_deferred',
  'outbox_not_scheduled',
  'weekly_digest_skipped',
  'merchant_memory_skipped',
  'over_budget_check_failed',
  'eb_request',
  'eb_request_failed',
  'nest_framework',
]);

/** What a log site hands to a logger instead of a sentence: an event plus allow-listed fields. */
export interface LogEvent {
  readonly [field: string]: string | number | boolean;
  readonly event: string;
}

/** Nest's own framework contexts. A message under one is still checked, never trusted. */
export const FRAMEWORK_CONTEXTS: ReadonlySet<string> = new Set([
  'NestFactory',
  'InstanceLoader',
  'RoutesResolver',
  'RouterExplorer',
  'NestApplication',
]);

/**
 * The closed set of logger contexts (OPS-001): every class that opens a Nest Logger and every literal
 * context at a log call site, plus Nest's framework contexts. Any other context is written as
 * `unlisted_context`, so a name passed as a context (`logger.error('x', 'Kowalski')`) never
 * reaches a line. A new logging class is a deliberate entry here (a spec scans the sources).
 */
export const UNLISTED_CONTEXT = 'unlisted_context';

export const LOG_CONTEXTS: ReadonlySet<string> = new Set([
  ...FRAMEWORK_CONTEXTS,
  'ExceptionHandler',
  'ExceptionsHandler',
  'Bootstrap',
  'EmbeddedWorker',
  'QueueRedis',
  'BankSyncProcessor',
  'BankSyncSchedulerService',
  'DeferredHouseholdExportQueue',
  'DispatchNotificationProcessor',
  'DrizzleNotificationOutbox',
  'EvaluateOverBudgetUseCase',
  'FxCronService',
  'HealthService',
  'HouseholdPurgeCronService',
  'LearnMerchantRuleUseCase',
  'NotificationCronService',
  'QueueModule',
  'RedisOpsMetrics',
  'SentryExceptionFilter',
]);

/** The fixed strings Nest writes at boot (from a real boot log); anything else is not logged. */
export const NEST_STATIC_MESSAGES: ReadonlySet<string> = new Set([
  'Starting Nest application...',
  'Nest application successfully started',
]);

/** Boot lines with a dynamic part (module, path): logged as `nest_framework`, text never. */
export const NEST_DYNAMIC_LINES: readonly RegExp[] = [
  /^[\w$]+ dependencies initialized$/,
  /^Mapped \{[^\n]*\} route$/,
  /^[\w$]+ \{[^\n]*\}:$/,
];

export const NEST_FRAMEWORK_EVENT = 'nest_framework';
export const UNLISTED_MESSAGE = 'unlisted_message';
