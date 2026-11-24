CREATE TABLE "doc_chunks" (
	"id" serial PRIMARY KEY NOT NULL,
	"page_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"heading" text DEFAULT '' NOT NULL,
	"text" text NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce("doc_chunks"."heading", '')), 'A') || setweight(to_tsvector('english', "doc_chunks"."text"), 'B')) STORED NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"path" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"revision" text NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "doc_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"product_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"location" text NOT NULL,
	"branch" text DEFAULT '' NOT NULL,
	"include_paths" text[] DEFAULT '{}'::text[] NOT NULL,
	"exclude_patterns" text[] DEFAULT '{}'::text[] NOT NULL,
	"sitemap_url" text DEFAULT '' NOT NULL,
	"max_pages" integer DEFAULT 2000 NOT NULL,
	"token" text,
	"sync_interval_hours" integer DEFAULT 24 NOT NULL,
	"last_sync_status" text DEFAULT 'never' NOT NULL,
	"last_sync_started_at" timestamp with time zone,
	"last_sync_finished_at" timestamp with time zone,
	"last_sync_message" text DEFAULT '' NOT NULL,
	"last_sync_stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_revision" text,
	"page_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "doc_sources_kind_ck" CHECK ("doc_sources"."kind" in ('github', 'website')),
	CONSTRAINT "doc_sources_status_ck" CHECK ("doc_sources"."last_sync_status" in ('never', 'running', 'ok', 'partial', 'error')),
	CONSTRAINT "doc_sources_interval_ck" CHECK ("doc_sources"."sync_interval_hours" between 0 and 720),
	CONSTRAINT "doc_sources_max_pages_ck" CHECK ("doc_sources"."max_pages" between 1 and 50000)
);
--> statement-breakpoint
ALTER TABLE "doc_chunks" ADD CONSTRAINT "doc_chunks_page_id_doc_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."doc_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_chunks" ADD CONSTRAINT "doc_chunks_source_id_doc_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."doc_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_pages" ADD CONSTRAINT "doc_pages_source_id_doc_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."doc_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_sources" ADD CONSTRAINT "doc_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "doc_sources" ADD CONSTRAINT "doc_sources_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "doc_chunks_page_idx" ON "doc_chunks" USING btree ("page_id","position");--> statement-breakpoint
CREATE INDEX "doc_chunks_source_idx" ON "doc_chunks" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "doc_chunks_search_idx" ON "doc_chunks" USING gin ("search");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_pages_source_path_uq" ON "doc_pages" USING btree ("source_id","path");