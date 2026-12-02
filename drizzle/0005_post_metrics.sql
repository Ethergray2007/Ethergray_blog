CREATE TABLE "post_metric_events" (
	"post_id" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"visitor_hash" varchar(64) NOT NULL,
	"window_bucket" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_metric_events_pk" PRIMARY KEY("post_id","kind","visitor_hash","window_bucket"),
	CONSTRAINT "post_metric_events_kind_allowed" CHECK ("post_metric_events"."kind" IN ('view', 'like'))
);
--> statement-breakpoint
CREATE TABLE "post_metrics" (
	"post_id" integer PRIMARY KEY NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"likes" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_metrics_non_negative" CHECK ("post_metrics"."views" >= 0 AND "post_metrics"."likes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "post_metric_events" ADD CONSTRAINT "post_metric_events_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_metrics" ADD CONSTRAINT "post_metrics_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_metric_events_kind_created_at_idx" ON "post_metric_events" USING btree ("kind","created_at");