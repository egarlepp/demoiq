ALTER TABLE "demo_sessions" ADD COLUMN "impactiq_status" text;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "impactiq_activity_id" text;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "impactiq_url" text;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "impactiq_error" text;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "impactiq_logged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_impactiq_ck" CHECK ("demo_sessions"."impactiq_status" is null or "demo_sessions"."impactiq_status" in ('pending', 'logged', 'failed'));