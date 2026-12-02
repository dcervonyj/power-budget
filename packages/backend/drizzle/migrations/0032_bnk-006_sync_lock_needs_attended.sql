ALTER TABLE "bank_connections" ADD COLUMN "sync_lock_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bank_connections" ADD COLUMN "needs_attended_sync" boolean DEFAULT false NOT NULL;
