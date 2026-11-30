import { sql, type SQL } from "drizzle-orm";
import type { DocSearchHit } from "@shared/doc-sources";
import type { Db } from "../db";

/**
 * Full-text search over synced documentation sections (Postgres tsvector, English stemming).
 * Headings weigh more than body text. `productSlug` keeps sources tagged for that product
 * plus sources tagged for no product.
 *
 * Pages containing every word are preferred. When none do, any-word matches are returned,
 * best first, because a question asked out loud rarely uses the documentation's exact words.
 */
export async function searchDocs(db: Db, query: string, opts: { productSlug?: string; limit?: number } = {}): Promise<DocSearchHit[]> {
  const q = query.trim().slice(0, 300);
  if (!q) return [];
  const all = await runSearch(db, q, opts, sql`websearch_to_tsquery('english', ${q})`);
  if (all.length) return all;
  // websearch_to_tsquery joins terms with "&"; the same query with "|" matches any of them.
  return runSearch(db, q, opts, sql`to_tsquery('english', replace(websearch_to_tsquery('english', ${q})::text, ' & ', ' | '))`);
}

async function runSearch(db: Db, q: string, opts: { productSlug?: string; limit?: number }, tsquery: SQL): Promise<DocSearchHit[]> {
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 50);
  const product = opts.productSlug ?? null;
  const res = await db.execute<{
    chunk_id: number;
    source_id: string;
    source_name: string;
    title: string;
    heading: string;
    url: string;
    snippet: string;
    rank: number;
  }>(sql`
    with q as (select ${tsquery} as query)
    select c.id as chunk_id, s.id as source_id, s.name as source_name, p.title, c.heading, p.url,
           ts_headline('english', c.text, q.query, 'StartSel=⟦, StopSel=⟧, MaxWords=40, MinWords=15, MaxFragments=2, FragmentDelimiter=" … "') as snippet,
           ts_rank_cd(c.search, q.query) as rank
    from doc_chunks c
    join doc_pages p on p.id = c.page_id
    join doc_sources s on s.id = c.source_id
    cross join q
    where c.search @@ q.query
      and s.enabled
      and (${product}::text is null or cardinality(s.product_slugs) = 0 or ${product}::text = any(s.product_slugs))
    order by rank desc, c.id
    limit ${limit}`);
  return res.rows.map((r) => ({
    chunkId: Number(r.chunk_id),
    sourceId: r.source_id,
    sourceName: r.source_name,
    title: r.title,
    heading: r.heading,
    url: r.url,
    snippet: r.snippet,
    rank: Number(r.rank),
  }));
}
