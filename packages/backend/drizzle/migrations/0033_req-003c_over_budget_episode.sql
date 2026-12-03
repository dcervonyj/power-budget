ALTER TABLE "planned_items" ADD COLUMN "over_budget_episode" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "planned_items" ADD COLUMN "over_budget_evaluation_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "planned_items_over_budget_pending_idx" ON "planned_items" USING btree ("plan_id") WHERE "planned_items"."over_budget_evaluation_pending";