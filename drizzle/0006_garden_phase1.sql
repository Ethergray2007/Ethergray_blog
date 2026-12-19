ALTER TABLE "notes" ADD COLUMN "mood" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "series_slug" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "series_order" integer;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "stage" text;--> statement-breakpoint
CREATE INDEX "posts_series_slug_order_idx" ON "posts" USING btree ("series_slug","series_order") WHERE "posts"."series_slug" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_stage_allowed" CHECK ("posts"."stage" IS NULL OR "posts"."stage" IN ('seedling', 'budding', 'evergreen'));