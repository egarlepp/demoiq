ALTER TABLE "demo_sessions" ADD COLUMN "product_slugs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD COLUMN "meeting_minutes" integer;--> statement-breakpoint
ALTER TABLE "demo_steps" ADD COLUMN "role" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_meeting_ck" CHECK ("demo_sessions"."meeting_minutes" is null or "demo_sessions"."meeting_minutes" in (30, 60, 90, 120));--> statement-breakpoint
ALTER TABLE "demo_steps" ADD CONSTRAINT "demo_steps_role_ck" CHECK ("demo_steps"."role" in ('opening', 'core', 'closing'));--> statement-breakpoint
UPDATE "demo_sessions" SET "product_slugs" = ARRAY["product_slug"];--> statement-breakpoint
UPDATE "demo_steps" s SET "role" = 'opening'
  FROM (SELECT "product_slug", min("position") AS p, count(*) AS n FROM "demo_steps" GROUP BY "product_slug") f
  WHERE s."product_slug" = f."product_slug" AND s."position" = f.p AND f.n > 1;--> statement-breakpoint
UPDATE "demo_steps" s SET "role" = 'closing'
  FROM (SELECT "product_slug", max("position") AS p, count(*) AS n FROM "demo_steps" GROUP BY "product_slug") l
  WHERE s."product_slug" = l."product_slug" AND s."position" = l.p AND l.n > 1
    AND s."title" ~* '(close|closing|wrap-up|wrap up|next steps)';
