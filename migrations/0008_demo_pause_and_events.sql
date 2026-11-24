CREATE TABLE "demo_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"demo_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"step_id" uuid,
	"step_index" integer,
	"step_title" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "demo_events_kind_ck" CHECK ("demo_events"."kind" in ('started', 'step', 'paused', 'resumed', 'completed', 'abandoned'))
);
--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "expected_outcome" text;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "expected_outcome_other" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "paused_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "pause_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_events" ADD CONSTRAINT "demo_events_demo_id_demo_sessions_id_fk" FOREIGN KEY ("demo_id") REFERENCES "public"."demo_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demo_events_demo_idx" ON "demo_events" USING btree ("demo_id","at");