import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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
import type { Role } from "./roles";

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
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email),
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
  sortOrder: integer("sort_order").notNull().default(0),
  ...contentMeta,
});

export const pains = pgTable("pains", {
  slug: text("slug").primaryKey(),
  label: text("label").notNull(),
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
  sortOrder: integer("sort_order").notNull().default(0),
  ...contentMeta,
});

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
    talkTrack: jsonb("talk_track").$type<string[]>().notNull().default([]),
    doSteps: jsonb("do_steps").$type<DoStep[]>().notNull().default([]),
    keyPoints: jsonb("key_points").$type<string[]>().notNull().default([]),
    why: text("why").notNull().default(""),
    checkIn: text("check_in").notNull().default(""),
    ...contentMeta,
  },
  (t) => [
    uniqueIndex("demo_steps_product_position_uq").on(t.productSlug, t.position),
    check("demo_steps_duration_ck", sql`${t.durationMinutes} between 0 and 120`),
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

export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type DemoStep = typeof demoSteps.$inferSelect;
export type DiscoveryQuestion = typeof discoveryQuestions.$inferSelect;
export type Objection = typeof objections.$inferSelect;
export type CompetitorCard = typeof competitorCards.$inferSelect;
export type KbEntry = typeof kbEntries.$inferSelect;
export type Persona = typeof personas.$inferSelect;
export type Pain = typeof pains.$inferSelect;
