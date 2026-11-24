ALTER TABLE "demo_sessions" ADD COLUMN "criteriaiq_request_id" integer;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "criteriaiq_url" text;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "criteriaiq_requested_at" timestamp with time zone;