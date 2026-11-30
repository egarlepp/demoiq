CREATE TABLE "sso_configs" (
	"provider" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"issuer_url" text,
	"tenant_id" text,
	"client_id" text,
	"client_secret" text,
	"allow_new_users" boolean DEFAULT false NOT NULL,
	"allowed_domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"default_role" text DEFAULT 'rep' NOT NULL,
	"group_claim" text DEFAULT 'groups' NOT NULL,
	"role_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sync_role_on_sign_in" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sso_configs_provider_ck" CHECK ("sso_configs"."provider" in ('okta', 'azure')),
	CONSTRAINT "sso_configs_default_role_ck" CHECK ("sso_configs"."default_role" in ('rep', 'se'))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "sso_provider" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "sso_external_id" text;--> statement-breakpoint
ALTER TABLE "sso_configs" ADD CONSTRAINT "sso_configs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_sso_identity_uq" ON "users" USING btree ("sso_provider","sso_external_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_sso_pair_ck" CHECK (("users"."sso_provider" is null) = ("users"."sso_external_id" is null));