ALTER TABLE "demo_sessions" ADD COLUMN "expected_outcomes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "demo_sessions" SET "expected_outcomes" = ARRAY["expected_outcome"] WHERE "expected_outcome" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "expected_outcome";
