/**
 * Crawls a documentation website: pages from its sitemap when it has one, otherwise by
 * following links from the start URL. Stays within the allowed URL prefixes, honours
 * robots.txt and noindex, and goes gently (a few requests at a time).
 */
import { extractHtml, type ExtractedDoc } from "./extract";
import { safeGet } from "./net";

const MAX_PAGE_BYTES = 5_000_000;
const MAX_SITEMAPS = 25;
const CONCURRENCY = 4;
const SKIP_EXT = /\.(pdf|png|jpe?g|gif|svg|webp|ico|zip|gz|tgz|exe|msi|dmg|mp4|mp3|webm|css|js|json|xml|txt|csv|xlsx?|docx?|pptx?)$/i;

export interface CrawledPage extends ExtractedDoc {
  url: string;
}

/** Strips the fragment and query, and the trailing "index.html", so one page has one address. */
export function normalizeUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    u.search = "";
    u.pathname = u.pathname.replace(/\/index\.html?$/i, "/");
    return u.href;
  } catch {
    return null;
  }
}

/** The start URL's folder: https://docs.x.com/product/intro -> https://docs.x.com/product/ */
export function defaultScope(start: string): string {
  const u = new URL(start);
  u.hash = "";
  u.search = "";
  if (!u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/[^/]*$/, "");
  return u.href;
}

interface RobotRules {
  allow: string[];
  disallow: string[];
}

/** The rules for user-agent "*" (or "DemoIQ-DocSync"), enough for Allow/Disallow prefixes. */
export function parseRobots(text: string): RobotRules {
  const rules: RobotRules = { allow: [], disallow: [] };
  let applies = false;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      const match = value === "*" || value.toLowerCase().startsWith("demoiq");
      applies = lastWasAgent ? applies || match : match;
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!applies || !value) continue;
    if (key === "allow") rules.allow.push(value);
    if (key === "disallow") rules.disallow.push(value);
  }
  return rules;
}

export function robotsAllows(rules: RobotRules, path: string): boolean {
  const longest = (list: string[]) => Math.max(-1, ...list.filter((p) => path.startsWith(p.replace(/\*.*$/, ""))).map((p) => p.length));
  return longest(rules.allow) >= longest(rules.disallow);
}

function sitemapLocs(xml: string): { pages: string[]; sitemaps: string[] } {
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]!.replace(/&amp;/g, "&"));
  return /<sitemapindex/i.test(xml) ? { pages: [], sitemaps: locs } : { pages: locs, sitemaps: [] };
}

export interface CrawlOptions {
  start: string;
  scopes: string[];
  excludePatterns: string[];
  sitemapUrl: string;
  maxPages: number;
  allowLocal: boolean;
  onPage: (page: CrawledPage) => Promise<void>;
  onError: (url: string, err: unknown) => void;
  /** A linked page that doesn't exist (404 or 410): a broken link, not a failed fetch. */
  onMissing?: (url: string) => void;
}

export interface CrawlResult {
  /** Normalized URLs of every page attempted, including failures, so failures don't delete stored pages. */
  attempted: Set<string>;
  usedSitemap: boolean;
  /** True when the page limit cut the crawl short. */
  capped: boolean;
}

export async function crawlWebsite(o: CrawlOptions): Promise<CrawlResult> {
  const startUrl = normalizeUrl(o.start)!;
  const scopes = (o.scopes.length ? o.scopes : [defaultScope(o.start)]).map((s) => normalizeUrl(s) ?? s);
  const inScope = (url: string) =>
    scopes.some((s) => url.startsWith(s)) && !SKIP_EXT.test(new URL(url).pathname) && !o.excludePatterns.some((p) => url.includes(p));

  const origin = new URL(startUrl).origin;
  let robots: RobotRules = { allow: [], disallow: [] };
  try {
    const r = await safeGet(`${origin}/robots.txt`, {
      allowLocal: o.allowLocal,
      maxBytes: 500_000,
      accept: "text/plain",
    });
    if (r.status === 200) robots = parseRobots(r.body);
  } catch {
    // No robots.txt: everything is allowed.
  }
  const allowed = (url: string) => robotsAllows(robots, new URL(url).pathname);

  // Sitemap first: it lists pages a link crawl can miss and costs no page fetches to discover.
  const fromSitemap = new Set<string>();
  const queue = [o.sitemapUrl || `${origin}/sitemap.xml`];
  for (let read = 0; queue.length && read < MAX_SITEMAPS; read++) {
    try {
      const r = await safeGet(queue.shift()!, {
        allowLocal: o.allowLocal,
        maxBytes: 50_000_000,
        accept: "application/xml,text/xml",
      });
      if (r.status !== 200) continue;
      const { pages, sitemaps } = sitemapLocs(r.body);
      queue.push(...sitemaps);
      for (const p of pages) {
        const n = normalizeUrl(p);
        if (n && inScope(n) && allowed(n)) fromSitemap.add(n);
      }
    } catch {
      // A missing or broken sitemap just means crawling by links.
    }
  }

  const usedSitemap = fromSitemap.size > 0;
  const pending: string[] = usedSitemap ? [...fromSitemap] : [startUrl];
  const seen = new Set<string>(pending);
  const attempted = new Set<string>();
  let capped = false;

  const visit = async (url: string) => {
    attempted.add(url);
    try {
      const r = await safeGet(url, {
        allowLocal: o.allowLocal,
        maxBytes: MAX_PAGE_BYTES,
      });
      if (r.status === 404 || r.status === 410) {
        // Gone for good: not kept, so a stored copy is removed at the end of the sync.
        attempted.delete(url);
        o.onMissing?.(url);
        return;
      }
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      if (!/html/i.test(r.contentType)) return;
      const finalUrl = normalizeUrl(r.url) ?? url;
      attempted.add(finalUrl);
      const page = extractHtml(r.body, finalUrl);
      if (!usedSitemap) {
        for (const href of page.links) {
          const n = normalizeUrl(href, finalUrl);
          if (n && !seen.has(n) && inScope(n) && allowed(n)) {
            seen.add(n);
            pending.push(n);
          }
        }
      }
      if (page.noindex || !inScope(finalUrl)) return;
      await o.onPage({
        url: finalUrl,
        title: page.title,
        sections: page.sections,
      });
    } catch (err) {
      o.onError(url, err);
    }
  };

  // Breadth-first in waves, so links found on one wave feed the next.
  while (pending.length && attempted.size < o.maxPages) {
    const wave = pending.splice(0, Math.min(pending.length, o.maxPages - attempted.size, 50));
    const workers = Array.from({ length: Math.min(CONCURRENCY, wave.length) }, async () => {
      while (wave.length) await visit(wave.shift()!);
    });
    await Promise.all(workers);
  }
  if (pending.length) capped = true;
  return { attempted, usedSitemap, capped };
}
