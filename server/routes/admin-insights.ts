import { sql, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { InsightsReport } from "@shared/insights";
import { requireRole } from "../auth/middleware";
import type { Db } from "../db";
import { ok } from "../lib/http";

const query = z.object({
  days: z.coerce.number().int().min(1).max(730).default(90),
  product: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
    .optional(),
});

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export async function buildInsights(db: Db, days: number, productSlug: string | null): Promise<InsightsReport> {
  const since = new Date(Date.now() - days * 86_400_000);
  // Every query below reads demo_sessions through this filter, aliased as d.
  const scope: SQL = productSlug
    ? sql`d.created_at >= ${since} and d.product_slug = ${productSlug}`
    : sql`d.created_at >= ${since}`;

  const [totals, byProduct, skipped, slow, unanswered, nextSteps, presenters] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      select count(*) as started,
             count(*) filter (where d.status = 'completed') as completed,
             count(*) filter (where d.status = 'abandoned') as abandoned,
             count(*) filter (where d.status = 'in_progress') as in_progress,
             avg(extract(epoch from (d.ended_at - d.started_at)) - d.paused_seconds)
               filter (where d.status = 'completed' and d.started_at is not null and d.ended_at is not null) as avg_seconds
      from demo_sessions d where ${scope}`),
    db.execute<Record<string, unknown>>(sql`
      select d.product_slug, p.name,
             count(*) as started,
             count(*) filter (where d.status = 'completed') as completed,
             avg(extract(epoch from (d.ended_at - d.started_at)) - d.paused_seconds)
               filter (where d.status = 'completed' and d.started_at is not null and d.ended_at is not null) as avg_seconds
      from demo_sessions d join products p on p.slug = d.product_slug
      where ${scope}
      group by d.product_slug, p.name
      order by count(*) desc, p.name`),
    // A step counts as skipped in a finished demo that lists it in skipped_step_ids.
    db.execute<Record<string, unknown>>(sql`
      with finished as (
        select d.product_slug, d.skipped_step_ids from demo_sessions d
        where ${scope} and d.status in ('completed', 'abandoned')
      ), per_product as (
        select product_slug, count(*) as demos from finished group by product_slug
      )
      select s.id as step_id, s.title, s.product_slug, p.name as product_name,
             count(*) as skipped, pp.demos
      from finished f
      cross join lateral unnest(f.skipped_step_ids) as sk(step_id)
      join demo_steps s on s.id::text = sk.step_id
      join products p on p.slug = s.product_slug
      join per_product pp on pp.product_slug = s.product_slug
      group by s.id, s.title, s.product_slug, p.name, pp.demos
      order by count(*) desc, s.title
      limit 10`),
    // Steps that run longest past their planned time, from the per-step timer.
    db.execute<Record<string, unknown>>(sql`
      with times as (
        select kv.key as step_id, kv.value::numeric as seconds
        from demo_sessions d cross join lateral jsonb_each_text(d.step_seconds) as kv
        where ${scope} and d.status = 'completed'
      )
      select s.id as step_id, s.title, s.product_slug, s.duration_minutes as planned_minutes,
             round(avg(t.seconds) / 60.0, 1) as avg_minutes, count(*) as demos
      from times t join demo_steps s on s.id::text = t.step_id
      where t.seconds > 0
      group by s.id, s.title, s.product_slug, s.duration_minutes
      having avg(t.seconds) / 60.0 > s.duration_minutes
      order by avg(t.seconds) / 60.0 - s.duration_minutes desc
      limit 10`),
    // Rescue Me questions with no knowledge base match: the list of answers worth writing.
    db.execute<Record<string, unknown>>(sql`
      select min(q.value->>'question') as question, count(*) as count,
             max((q.value->>'at')::timestamptz) as last_asked_at,
             array_agg(distinct d.product_slug) as product_slugs
      from demo_sessions d cross join lateral jsonb_array_elements(d.rescue_queries) as q(value)
      where ${scope} and (q.value->>'kbEntryId') is null and length(trim(q.value->>'question')) > 0
      group by lower(trim(q.value->>'question'))
      order by count(*) desc, max((q.value->>'at')::timestamptz) desc
      limit 25`),
    db.execute<Record<string, unknown>>(sql`
      select d.next_step, count(*) as count from demo_sessions d
      where ${scope} and d.status = 'completed' and d.next_step is not null
      group by d.next_step order by count(*) desc`),
    db.execute<Record<string, unknown>>(sql`
      select u.id as user_id, u.display_name, u.email,
             count(*) as started,
             count(*) filter (where d.status = 'completed') as completed,
             max(d.created_at) as last_demo_at
      from demo_sessions d join users u on u.id = d.user_id
      where ${scope}
      group by u.id, u.display_name, u.email
      order by count(*) desc, u.display_name
      limit 50`),
  ]);

  const t = totals.rows[0] ?? {};
  const completed = num(t.completed);
  const abandoned = num(t.abandoned);
  return {
    window: { days, productSlug, since: since.toISOString() },
    totals: {
      started: num(t.started),
      completed,
      abandoned,
      inProgress: num(t.in_progress),
      completionRate: completed + abandoned > 0 ? completed / (completed + abandoned) : null,
      avgDurationSeconds: numOrNull(t.avg_seconds) === null ? null : Math.round(num(t.avg_seconds)),
    },
    byProduct: byProduct.rows.map((r) => ({
      productSlug: String(r.product_slug),
      name: String(r.name),
      started: num(r.started),
      completed: num(r.completed),
      avgDurationSeconds: numOrNull(r.avg_seconds) === null ? null : Math.round(num(r.avg_seconds)),
    })),
    skippedSteps: skipped.rows.map((r) => ({
      stepId: String(r.step_id),
      title: String(r.title),
      productSlug: String(r.product_slug),
      productName: String(r.product_name),
      skipped: num(r.skipped),
      demos: num(r.demos),
    })),
    slowSteps: slow.rows.map((r) => ({
      stepId: String(r.step_id),
      title: String(r.title),
      productSlug: String(r.product_slug),
      plannedMinutes: num(r.planned_minutes),
      avgMinutes: num(r.avg_minutes),
      demos: num(r.demos),
    })),
    unanswered: unanswered.rows.map((r) => ({
      question: String(r.question),
      count: num(r.count),
      lastAskedAt: iso(r.last_asked_at),
      productSlugs: (r.product_slugs as string[] | null) ?? [],
    })),
    nextSteps: nextSteps.rows.map((r) => ({ nextStep: String(r.next_step), count: num(r.count) })),
    presenters: presenters.rows.map((r) => ({
      userId: String(r.user_id),
      displayName: String(r.display_name),
      email: String(r.email),
      started: num(r.started),
      completed: num(r.completed),
      lastDemoAt: iso(r.last_demo_at),
    })),
  };
}

export function adminInsightsRouter(db: Db): Router {
  const router = Router();
  router.use(requireRole("admin"));

  router.get("/", async (req, res) => {
    const q = query.parse(req.query);
    ok(res, await buildInsights(db, q.days, q.product ?? null));
  });

  return router;
}
