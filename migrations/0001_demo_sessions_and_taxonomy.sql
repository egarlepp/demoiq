CREATE TABLE "demo_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_slug" text NOT NULL,
	"prospect_name" text DEFAULT '' NOT NULL,
	"pain_slug" text,
	"persona_slugs" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"discovery_answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"current_step_index" integer DEFAULT 0 NOT NULL,
	"step_seconds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"skipped_step_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"step_notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"competitors_mentioned" text[] DEFAULT '{}'::text[] NOT NULL,
	"rescue_queries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resonated" text[] DEFAULT '{}'::text[] NOT NULL,
	"next_step" text,
	"wrap_up_notes" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_sessions_status_ck" CHECK ("demo_sessions"."status" in ('in_progress', 'completed', 'abandoned'))
);
--> statement-breakpoint
ALTER TABLE "pains" ADD COLUMN "product_slugs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "personas" ADD COLUMN "group_label" text DEFAULT 'Other' NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demo_sessions" ADD CONSTRAINT "demo_sessions_product_slug_products_slug_fk" FOREIGN KEY ("product_slug") REFERENCES "public"."products"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "demo_sessions_user_idx" ON "demo_sessions" USING btree ("user_id","created_at");--> statement-breakpoint
-- Backfill the starter taxonomy (scripts/starter-taxonomy.ts) into installs created before this migration.
UPDATE "personas" SET "group_label" = 'Security' WHERE "slug" IN ('ciso', 'security-analyst', 'soc') AND "group_label" = 'Other';--> statement-breakpoint
UPDATE "personas" SET "group_label" = 'IT' WHERE "slug" IN ('it-director', 'it-mgr', 'sysadmin', 'cto', 'ops') AND "group_label" = 'Other';--> statement-breakpoint
UPDATE "personas" SET "group_label" = 'Compliance & risk' WHERE "slug" IN ('compliance', 'dpo', 'risk', 'legal') AND "group_label" = 'Other';--> statement-breakpoint
UPDATE "personas" SET "group_label" = 'Business' WHERE "slug" IN ('finance', 'coo', 'procurement', 'hr') AND "group_label" = 'Other';--> statement-breakpoint
UPDATE "personas" SET "group_label" = 'Partners & sales' WHERE "slug" IN ('msp', 'sdr') AND "group_label" = 'Other';--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('1secure', 'auditor', 'entraid', 'dataclass', 'pingcastle')) WHERE "slug" = 'compliance' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('auditor', 'entraid', 'epp', 'dataclass', '1secure')) WHERE "slug" = 'insider' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('privilege', 'auditor', 'entraid', 'pingcastle')) WHERE "slug" = 'privilege' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('dataclass', 'epp', 'auditor')) WHERE "slug" = 'data' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('epp', 'dataclass')) WHERE "slug" = 'dlp' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('pingcastle', 'auditor', '1secure', 'privilege')) WHERE "slug" = 'ad' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('auditor', '1secure', 'pingcastle', 'privilege')) WHERE "slug" = 'ransomware' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('entraid', '1secure')) WHERE "slug" = 'cloud' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('auditor', 'entraid', 'privilege', 'pingcastle', 'dataclass')) WHERE "slug" = 'overprovisioned' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('dataclass', 'auditor', 'epp')) WHERE "slug" = 'gdpr' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('1secure')) WHERE "slug" = 'msp-visibility' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('auditor', 'entraid', 'privilege')) WHERE "slug" = 'offboarding' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('epp', 'entraid')) WHERE "slug" = 'shadow-it' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('dataclass', 'auditor')) WHERE "slug" = 'stale-data' AND "product_slugs" = '{}'::text[];--> statement-breakpoint
UPDATE "pains" SET "product_slugs" = ARRAY(SELECT "slug" FROM "products" WHERE "slug" IN ('privilege', 'entraid', 'auditor')) WHERE "slug" = 'third-party' AND "product_slugs" = '{}'::text[];
