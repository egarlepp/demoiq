ALTER TABLE "demo_sessions" DROP CONSTRAINT "demo_sessions_impactiq_ck";--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "demo_type";--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "impactiq_status";--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "impactiq_activity_id";--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "impactiq_url";--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "impactiq_error";--> statement-breakpoint
ALTER TABLE "demo_sessions" DROP COLUMN "impactiq_logged_at";--> statement-breakpoint
DELETE FROM "settings" WHERE "key" LIKE 'impactiq.%';
