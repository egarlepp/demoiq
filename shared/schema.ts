import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { StepRole } from "./demo-plan";
import type { Role } from "./roles";
import type { SsoProvider } from "./sso";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

// ─── People and access ────────────────────────────────────────────────────────

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Trimmed and lower-cased. This is the cross-app join key shared with ImpactIQ and CriteriaIQ. */
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    role: text("role").$type<Role>().notNull().default("rep"),
    /** scrypt hash for local sign-in; null for SSO-only accounts. */
    passwordHash: text("password_hash"),
    /** Single sign-on identity: which provider, and its durable user id (Okta `sub`, Entra `oid`). Never matched by email. */
    ssoProvider: text("sso_provider").$type<SsoProvider>(),
    ssoExternalId: text("sso_external_id"),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email),
    uniqueIndex("users_sso_identity_uq").on(t.ssoProvider, t.ssoExternalId),
    check("users_sso_pair_ck", sql`(${t.ssoProvider} is null) = (${t.ssoExternalId} is null)`),
    check("users_role_ck", sql`${t.role} in ('rep', 'se', 'admin')`),
    check("users_email_lower_ck", sql`${t.email} = lower(trim(${t.email}))`),
  ],
);

/** Append-only record of every admin and auth action. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    ip: text("ip"),
  },
  (t) => [index("audit_log_at_idx").on(t.at), index("audit_log_actor_idx").on(t.actorId)],
);

/**
 * Key/value app settings. Non-secret values live in `value`; secrets (AI keys,
 * ImpactIQ/CriteriaIQ tokens, GitHub tokens) live AES-256-GCM encrypted in
 * `secret` and are never returned by the API in clear text.
 */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>(),
  secret: text("secret"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
});

/** Facts about this install that aren't settings, such as the encryption key check (server/key-check.ts). */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  ...timestamps,
});

/** One row per single sign-on provider. The client secret is AES-256-GCM encrypted. */
export const ssoConfigs = pgTable(
  "sso_configs",
  {
    provider: text("provider").$type<SsoProvider>().primaryKey(),
    enabled: boolean("enabled").notNull().default(false),
    /** Okta: the org domain or authorization server URL. Unused for Entra ID. */
    issuerUrl: text("issuer_url"),
    /** Entra ID: the directory (tenant) id or a verified domain. Unused for Okta. */
    tenantId: text("tenant_id"),
    clientId: text("client_id"),
    clientSecret: text("client_secret"),
    /** Create a DemoIQ account on first sign-in for people from an allowed domain. */
    allowNewUsers: boolean("allow_new_users").notNull().default(false),
    allowedDomains: text("allowed_domains").array().notNull().default(sql`'{}'::text[]`),
    defaultRole: text("default_role").$type<Role>().notNull().default("rep"),
    groupClaim: text("group_claim").notNull().default("groups"),
    /** IdP group name -> DemoIQ role. The highest matching role wins. */
    roleMapping: jsonb("role_mapping").$type<Record<string, Role>>().notNull().default({}),
    /** Re-apply the group mapping on every sign-in, not only when the account is created. */
    syncRoleOnSignIn: boolean("sync_role_on_sign_in").notNull().default(false),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    check("sso_configs_provider_ck", sql`${t.provider} in ('okta', 'azure')`),
    check("sso_configs_default_role_ck", sql`${t.defaultRole} in ('rep', 'se')`),
  ],
);

export type SsoConfig = typeof ssoConfigs.$inferSelect;

// ─── Content library ──────────────────────────────────────────────────────────

export type ContentStatus = "draft" | "published" | "retired";

const contentMeta = {
  status: text("status").$type<ContentStatus>().notNull().default("published"),
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
};

export const personas = pgTable("personas", {
  slug: text("slug").primaryKey(),
  label: text("label").notNull(),
  /** Heading the setup screen groups this persona under (Security, IT, Compliance & risk, ...). */
  groupLabel: text("group_label").notNull().default("Other"),
  sortOrder: integer("sort_order").notNull().default(0),
  ...contentMeta,
});

export const pains = pgTable("pains", {
  slug: text("slug").primaryKey(),
  label: text("label").notNull(),
  /** Products this pain is most relevant to; the setup screen lists these first. Empty = relevant to every product. */
  productSlugs: text("product_slugs").array().notNull().default(sql`'{}'::text[]`),
  sortOrder: integer("sort_order").notNull().default(0),
  ...contentMeta,
});

/**
 * One demoable product or module. Modules that share a family (e.g. Auditor's
 * "File Servers & AD" and "Entra ID") carry the same `family` and their own `moduleLabel`.
 */
export const products = pgTable("products", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull().default(""),
  family: text("family").notNull(),
  moduleLabel: text("module_label"),
  closingQuestion: text("closing_question").notNull().default(""),
  /** Options offered on the wrap-up screen under "What resonated most?". */
  resonatedOptions: jsonb("resonated_options").$type<string[]>().notNull().default([]),
  /** Lucide icon name and colour shown wherever the product appears; `image` (a data URI) wins over the icon. */
  icon: text("icon"),
  iconColor: text("icon_color"),
  image: text("image"),
  sortOrder: integer("sort_order").notNull().default(0),
  /**
   * The CriteriaIQ item this was imported from or linked to: "solution:<id>" or
   * "component:<solution id>:<component id>". Null for solutions made only in DemoIQ.
   */
  criteriaiqRef: text("criteriaiq_ref"),
  ...contentMeta,
}, (t) => [uniqueIndex("products_criteriaiq_ref_uq").on(t.criteriaiqRef)]);

export interface DoStep {
  action: string;
  nav: string;
  tip: string;
}

export const demoSteps = pgTable(
  "demo_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    optional: boolean("optional").notNull().default(false),
    /** "opening" and "closing" steps are used once in a demo that combines solutions (shared/demo-plan.ts). */
    role: text("role").$type<StepRole>().notNull().default("core"),
    talkTrack: jsonb("talk_track").$type<string[]>().notNull().default([]),
    doSteps: jsonb("do_steps").$type<DoStep[]>().notNull().default([]),
    keyPoints: jsonb("key_points").$type<string[]>().notNull().default([]),
    why: text("why").notNull().default(""),
    checkIn: text("check_in").notNull().default(""),
    /** Lucide icon name and colour shown on the step while demoing. */
    icon: text("icon"),
    iconColor: text("icon_color"),
    ...contentMeta,
  },
  (t) => [
    uniqueIndex("demo_steps_product_position_uq").on(t.productSlug, t.position),
    check("demo_steps_duration_ck", sql`${t.durationMinutes} between 0 and 120`),
    check("demo_steps_role_ck", sql`${t.role} in ('opening', 'core', 'closing')`),
  ],
);

export type ImpactType = "ok" | "warn" | "info";

export interface DiscoveryOption {
  label: string;
  impactType: ImpactType;
  impactText: string;
}

export const discoveryQuestions = pgTable(
  "discovery_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    position: integer("position").notNull(),
    question: text("question").notNull(),
    hint: text("hint").notNull().default(""),
    options: jsonb("options").$type<DiscoveryOption[]>().notNull().default([]),
    ...contentMeta,
  },
  (t) => [uniqueIndex("discovery_product_position_uq").on(t.productSlug, t.position)],
);

export const objections = pgTable(
  "objections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    position: integer("position").notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    ...contentMeta,
  },
  (t) => [uniqueIndex("objections_product_position_uq").on(t.productSlug, t.position)],
);

export interface CompetitorPoint {
  headline: string;
  detail: string;
}

export const competitorCards = pgTable(
  "competitor_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onDelete: "cascade", onUpdate: "cascade" }),
    competitorKey: text("competitor_key").notNull(),
    competitorLabel: text("competitor_label").notNull(),
    position: integer("position").notNull(),
    points: jsonb("points").$type<CompetitorPoint[]>().notNull().default([]),
    ...contentMeta,
  },
  (t) => [uniqueIndex("competitor_cards_product_key_uq").on(t.productSlug, t.competitorKey)],
);

/** Rescue Me knowledge base. `productSlugs` empty means "applies to every product". */
export const kbEntries = pgTable(
  "kb_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productSlugs: text("product_slugs").array().notNull().default(sql`'{}'::text[]`),
    keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    ...contentMeta,
  },
  (t) => [uniqueIndex("kb_entries_question_uq").on(t.question)],
);

// ─── Documentation sources ────────────────────────────────────────────────────

export type DocSourceKind = "github" | "website";
export type DocSyncStatus = "never" | "running" | "ok" | "partial" | "error";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/**
 * A place DemoIQ copies product documentation from: a GitHub repository (markdown files) or a
 * documentation website (HTML pages, found through its sitemap or by following links).
 * Rescue Me searches the copied text, so answers can cite the docs.
 */
export const docSources = pgTable(
  "doc_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<DocSourceKind>().notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Products these docs are about. Empty = all products. */
    productSlugs: text("product_slugs").array().notNull().default(sql`'{}'::text[]`),
    /** GitHub: "owner/repo". Website: the start URL. */
    location: text("location").notNull(),
    /** GitHub only; empty = the repository's default branch. */
    branch: text("branch").notNull().default(""),
    /** GitHub: folders to copy (empty = whole repo). Website: URL prefixes to stay within (empty = the start URL's folder). */
    includePaths: text("include_paths").array().notNull().default(sql`'{}'::text[]`),
    /** Paths or URLs containing any of these are skipped. */
    excludePatterns: text("exclude_patterns").array().notNull().default(sql`'{}'::text[]`),
    /** Website only: sitemap to read; empty = try /sitemap.xml, then follow links. */
    sitemapUrl: text("sitemap_url").notNull().default(""),
    maxPages: integer("max_pages").notNull().default(2000),
    /** GitHub only: token for private repositories or higher rate limits, AES-256-GCM encrypted. */
    token: text("token"),
    /** Hours between automatic syncs; 0 = only when an admin clicks "Sync now". */
    syncIntervalHours: integer("sync_interval_hours").notNull().default(24),
    lastSyncStatus: text("last_sync_status").$type<DocSyncStatus>().notNull().default("never"),
    lastSyncStartedAt: timestamp("last_sync_started_at", { withTimezone: true }),
    lastSyncFinishedAt: timestamp("last_sync_finished_at", { withTimezone: true }),
    lastSyncMessage: text("last_sync_message").notNull().default(""),
    /** What the last sync did: pages added, changed, unchanged, removed, failed. */
    lastSyncStats: jsonb("last_sync_stats").$type<Record<string, number>>().notNull().default({}),
    /** GitHub: commit the last successful sync copied. */
    lastRevision: text("last_revision"),
    pageCount: integer("page_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    check("doc_sources_kind_ck", sql`${t.kind} in ('github', 'website')`),
    check("doc_sources_status_ck", sql`${t.lastSyncStatus} in ('never', 'running', 'ok', 'partial', 'error')`),
    check("doc_sources_interval_ck", sql`${t.syncIntervalHours} between 0 and 720`),
    check("doc_sources_max_pages_ck", sql`${t.maxPages} between 1 and 50000`),
  ],
);

/** One copied document: a markdown file or a web page, as plain text. */
export const docPages = pgTable(
  "doc_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => docSources.id, { onDelete: "cascade" }),
    /** GitHub: file path in the repo. Website: the normalized URL. */
    path: text("path").notNull(),
    /** Where a person reads it. */
    url: text("url").notNull(),
    title: text("title").notNull(),
    /** Change detection: the git blob sha, or a hash of the page text. */
    revision: text("revision").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("doc_pages_source_path_uq").on(t.sourceId, t.path)],
);

/** A section of a page (split at headings), the unit search returns and AI answers cite. */
export const docChunks = pgTable(
  "doc_chunks",
  {
    id: serial("id").primaryKey(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => docPages.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => docSources.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    heading: text("heading").notNull().default(""),
    text: text("text").notNull(),
    search: tsvector("search")
      .notNull()
      .generatedAlwaysAs(
        (): SQL =>
          sql`setweight(to_tsvector('english', coalesce(${docChunks.heading}, '')), 'A') || setweight(to_tsvector('english', ${docChunks.text}), 'B')`,
      ),
  },
  (t) => [
    index("doc_chunks_page_idx").on(t.pageId, t.position),
    index("doc_chunks_source_idx").on(t.sourceId),
    index("doc_chunks_search_idx").using("gin", t.search),
  ],
);

export type DocSource = typeof docSources.$inferSelect;
export type DocPage = typeof docPages.$inferSelect;

// ─── Content history ──────────────────────────────────────────────────────────

export const CONTENT_TYPES = ["product", "step", "discovery", "objection", "competitor", "kb", "persona", "pain"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

/**
 * Every admin change to a content item stores the full row as it was after the change,
 * so any earlier version can be viewed and restored. Append-only.
 */
export const contentVersions = pgTable(
  "content_versions",
  {
    id: serial("id").primaryKey(),
    contentType: text("content_type").$type<ContentType>().notNull(),
    contentId: text("content_id").notNull(),
    version: integer("version").notNull(),
    action: text("action").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorEmail: text("actor_email"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("content_versions_item_version_uq").on(t.contentType, t.contentId, t.version)],
);

// ─── Demo runs ────────────────────────────────────────────────────────────────

export type DemoStatus = "in_progress" | "completed" | "abandoned";

export interface RescueQuery {
  question: string;
  kbEntryId: string | null;
  at: string;
}

/** pending: being sent; logged: ImpactIQ has a draft activity for it; failed: see impactiq_error. */
export type ImpactIqStatus = "pending" | "logged" | "failed";

/**
 * One demo, from setup to wrap-up. Saved as it runs so a refresh or a dropped
 * connection loses nothing, and later steps read it to log the demo in ImpactIQ
 * and to show admins which steps get skipped and which questions go unanswered.
 */
export const demoSessions = pgTable(
  "demo_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onDelete: "restrict", onUpdate: "cascade" }),
    /** Every solution (component) the demo covers, in the order chosen; productSlug is the first. */
    productSlugs: text("product_slugs").array().notNull().default(sql`'{}'::text[]`),
    /** How long the meeting is (MEETING_LENGTHS); the plan is fitted to it. Null fits nothing. */
    meetingMinutes: integer("meeting_minutes"),
    prospectName: text("prospect_name").notNull().default(""),
    painSlug: text("pain_slug"),
    personaSlugs: text("persona_slugs").array().notNull().default(sql`'{}'::text[]`),
    status: text("status").$type<DemoStatus>().notNull().default("in_progress"),
    /** discovery question id -> chosen option label */
    discoveryAnswers: jsonb("discovery_answers").$type<Record<string, string>>().notNull().default({}),
    currentStepIndex: integer("current_step_index").notNull().default(0),
    /** demo step id -> seconds spent on it */
    stepSeconds: jsonb("step_seconds").$type<Record<string, number>>().notNull().default({}),
    skippedStepIds: text("skipped_step_ids").array().notNull().default(sql`'{}'::text[]`),
    /** demo step id -> presenter's note */
    stepNotes: jsonb("step_notes").$type<Record<string, string>>().notNull().default({}),
    competitorsMentioned: text("competitors_mentioned").array().notNull().default(sql`'{}'::text[]`),
    rescueQueries: jsonb("rescue_queries").$type<RescueQuery[]>().notNull().default([]),
    resonated: text("resonated").array().notNull().default(sql`'{}'::text[]`),
    nextStep: text("next_step"),
    wrapUpNotes: text("wrap_up_notes").notNull().default(""),
    /** Every outcome the presenter expects the demo to lead to (EXPECTED_OUTCOMES), set before it starts. */
    expectedOutcomes: text("expected_outcomes").array().notNull().default(sql`'{}'::text[]`),
    /** The presenter's own words when expectedOutcomes includes "Other". */
    expectedOutcomeOther: text("expected_outcome_other").notNull().default(""),
    /** The type of demo, one of the presenter's ImpactIQ Demo Subtypes; sent with the activity. */
    demoType: text("demo_type"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Set while the demo is paused; the clock doesn't run. */
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    /** Total time spent paused, in seconds, not counting a pause still open. */
    pausedSeconds: integer("paused_seconds").notNull().default(0),
    pauseCount: integer("pause_count").notNull().default(0),
    /** Logging the finished demo to ImpactIQ: null until tried (or when ImpactIQ isn't set up). */
    impactiqStatus: text("impactiq_status").$type<ImpactIqStatus>(),
    impactiqActivityId: text("impactiq_activity_id"),
    /** Opens the activity in ImpactIQ, as ImpactIQ reported it. */
    impactiqUrl: text("impactiq_url"),
    impactiqError: text("impactiq_error"),
    impactiqLoggedAt: timestamp("impactiq_logged_at", { withTimezone: true }),
    /** The CriteriaIQ evaluation request filed for a "POC or trial" next step, if any. */
    criteriaiqRequestId: integer("criteriaiq_request_id"),
    criteriaiqUrl: text("criteriaiq_url"),
    criteriaiqRequestedAt: timestamp("criteriaiq_requested_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    check("demo_sessions_impactiq_ck", sql`${t.impactiqStatus} is null or ${t.impactiqStatus} in ('pending', 'logged', 'failed')`),
    index("demo_sessions_user_idx").on(t.userId, t.createdAt),
    check("demo_sessions_meeting_ck", sql`${t.meetingMinutes} is null or ${t.meetingMinutes} in (30, 60, 90, 120)`),
    check("demo_sessions_status_ck", sql`${t.status} in ('in_progress', 'completed', 'abandoned')`),
  ],
);

export type DemoSession = typeof demoSessions.$inferSelect;

export type DemoEventKind = "started" | "step" | "paused" | "resumed" | "completed" | "abandoned";

/**
 * The audit trail of one demo: when it started, each step it moved to (and any step skipped on the
 * way), each pause and resume, and how it ended. Written by the server, so the times are the server's.
 * Step titles are copied in, so the trail still reads right after the content changes.
 */
export const demoEvents = pgTable(
  "demo_events",
  {
    id: serial("id").primaryKey(),
    demoId: uuid("demo_id")
      .notNull()
      .references(() => demoSessions.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    kind: text("kind").$type<DemoEventKind>().notNull(),
    /** For "step": the step moved to. */
    stepId: uuid("step_id"),
    stepIndex: integer("step_index"),
    stepTitle: text("step_title"),
    /** For "step": the step left and whether it was skipped. For "resumed": seconds paused. */
    detail: jsonb("detail").$type<DemoEventDetail>().notNull().default({}),
  },
  (t) => [
    index("demo_events_demo_idx").on(t.demoId, t.at),
    check("demo_events_kind_ck", sql`${t.kind} in ('started', 'step', 'paused', 'resumed', 'completed', 'abandoned')`),
  ],
);

export interface DemoEventDetail {
  fromStepTitle?: string;
  fromStepIndex?: number;
  skippedFrom?: boolean;
  pausedSeconds?: number;
}

export type DemoEvent = typeof demoEvents.$inferSelect;
export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type DemoStep = typeof demoSteps.$inferSelect;
export type DiscoveryQuestion = typeof discoveryQuestions.$inferSelect;
export type Objection = typeof objections.$inferSelect;
export type CompetitorCard = typeof competitorCards.$inferSelect;
export type KbEntry = typeof kbEntries.$inferSelect;
export type Persona = typeof personas.$inferSelect;
export type Pain = typeof pains.$inferSelect;
