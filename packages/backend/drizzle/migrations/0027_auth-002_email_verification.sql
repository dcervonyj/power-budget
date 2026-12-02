CREATE TABLE "email_verification_tokens" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- AUTH-002: every account that exists before email verification became mandatory is treated as
-- verified (they signed in by magic link or Google, or belong to the PO household), so no
-- existing user is locked out.
UPDATE "users" SET "email_verified_at" = now() WHERE "email_verified_at" IS NULL;
--> statement-breakpoint
-- AUTH-002: bumped when an unverified account is claimed; refresh and access tokens carry the
-- version they were issued under and stop working once it moved on.
ALTER TABLE "users" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;
