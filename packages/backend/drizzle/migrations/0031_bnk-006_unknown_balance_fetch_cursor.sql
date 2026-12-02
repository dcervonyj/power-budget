ALTER TABLE "bank_accounts" ALTER COLUMN "balance_minor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "fetch_cursor" jsonb;