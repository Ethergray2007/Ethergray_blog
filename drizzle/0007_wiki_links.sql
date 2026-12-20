CREATE TABLE "post_links" (
	"source_post_id" integer NOT NULL,
	"target_slug" text NOT NULL,
	"context_snippet" text DEFAULT '' NOT NULL,
	CONSTRAINT "post_links_pk" PRIMARY KEY("source_post_id","target_slug")
);
--> statement-breakpoint
ALTER TABLE "post_links" ADD CONSTRAINT "post_links_source_post_id_posts_id_fk" FOREIGN KEY ("source_post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_links_target_slug_idx" ON "post_links" USING btree ("target_slug");