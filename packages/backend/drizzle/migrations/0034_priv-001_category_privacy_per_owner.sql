-- PRIV-001: each member sets the privacy level of their OWN transactions in a category.
--
-- Before: one row per category (PK category_id), written by any member, applied to
-- every member's transactions, so a partner could set full_detail and read the other
-- member's descriptions, amounts and dates (deep review M1).
-- After: one row per (household, category, owner). A member's transactions are shown
-- to the others at the level that member set; no row means total_only (most private).
--
-- Data: the existing row becomes the level of the member who last set it (updated_by),
-- i.e. the only member who ever chose that level. Every other member has no row and
-- falls to total_only, so the migration never widens what anyone shares.
ALTER TABLE "category_privacy" RENAME COLUMN "updated_by" TO "owner_user_id";--> statement-breakpoint
ALTER TABLE "category_privacy" RENAME CONSTRAINT "category_privacy_updated_by_users_id_fk" TO "category_privacy_owner_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "category_privacy" DROP CONSTRAINT "category_privacy_pkey";--> statement-breakpoint
ALTER TABLE "category_privacy" ADD CONSTRAINT "category_privacy_household_id_category_id_owner_user_id_pk" PRIMARY KEY("household_id","category_id","owner_user_id");--> statement-breakpoint
ALTER TABLE "category_privacy" ALTER COLUMN "level" SET DEFAULT 'total_only';--> statement-breakpoint

-- Second layer under the use case: the request's user (app.user_id, set by ScopedPool)
-- can insert or update only their own row. RESTRICTIVE, so it narrows tenant_isolation.
CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE POLICY owner_insert ON "category_privacy" AS RESTRICTIVE FOR INSERT
  WITH CHECK ((SELECT app_rls_bypass()) OR owner_user_id = (SELECT app_current_user_id()));
--> statement-breakpoint
CREATE POLICY owner_update ON "category_privacy" AS RESTRICTIVE FOR UPDATE
  USING ((SELECT app_rls_bypass()) OR owner_user_id = (SELECT app_current_user_id()))
  WITH CHECK ((SELECT app_rls_bypass()) OR owner_user_id = (SELECT app_current_user_id()));
