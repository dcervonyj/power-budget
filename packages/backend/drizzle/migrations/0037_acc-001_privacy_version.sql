ALTER TABLE "households" ADD COLUMN "privacy_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications_outbox" ADD COLUMN "privacy_version" integer;