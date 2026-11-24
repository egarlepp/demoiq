import { z } from "zod";
import type { DocSourceKind, DocSyncStatus } from "./schema";

const slug = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const list = (max: number, itemMax: number) => z.array(z.string().trim().min(1).max(itemMax)).max(max).default([]);

const common = {
  name: z.string().trim().min(1, "required").max(200),
  enabled: z.boolean().default(true),
  productSlugs: z.array(slug).max(50).default([]),
  excludePatterns: list(50, 300),
  maxPages: z.number().int().min(1).max(50000).default(2000),
  syncIntervalHours: z.number().int().min(0).max(720).default(24),
};

/** What an admin saves for a source. A blank token keeps the saved one; `clearToken` removes it. */
export const docSourceBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("github"),
    ...common,
    /** "owner/repo", or a github.com URL that is reduced to it. */
    location: z
      .string()
      .trim()
      .transform((v) =>
        v
          .replace(/^https?:\/\/github\.com\//i, "")
          .replace(/\.git$/i, "")
          .replace(/\/+$/, ""),
      )
      .pipe(z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/, "use owner/repo, like netwrix/docs")),
    branch: z.string().trim().max(200).default(""),
    /** Folders to copy, like docs/auditor/10.9. Empty copies every markdown file in the repository. */
    includePaths: z
      .array(
        z
          .string()
          .trim()
          .transform((v) => v.replace(/^\/+|\/+$/g, ""))
          .pipe(z.string().min(1).max(300)),
      )
      .max(100)
      .default([]),
    token: z.string().trim().max(500).default(""),
    clearToken: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal("website"),
    ...common,
    location: z.string().trim().url("must be a full URL, like https://docs.example.com/product/").max(1000),
    /** URL prefixes the crawler stays within. Empty = the start URL's folder. */
    includePaths: z.array(z.string().trim().url().max(1000)).max(50).default([]),
    sitemapUrl: z.union([z.literal(""), z.string().trim().url().max(1000)]).default(""),
  }),
]);
export type DocSourceBody = z.input<typeof docSourceBody>;

export interface DocSourceView {
  id: string;
  kind: DocSourceKind;
  name: string;
  enabled: boolean;
  productSlugs: string[];
  location: string;
  branch: string;
  includePaths: string[];
  excludePatterns: string[];
  sitemapUrl: string;
  maxPages: number;
  tokenSet: boolean;
  syncIntervalHours: number;
  lastSyncStatus: DocSyncStatus;
  lastSyncStartedAt: string | null;
  lastSyncFinishedAt: string | null;
  lastSyncMessage: string;
  lastSyncStats: Record<string, number>;
  lastRevision: string | null;
  pageCount: number;
  nextSyncAt: string | null;
  updatedAt: string;
}

export interface DocSearchHit {
  chunkId: number;
  sourceId: string;
  sourceName: string;
  title: string;
  heading: string;
  url: string;
  /** The matching passage with matched words wrapped in ⟦ ⟧. */
  snippet: string;
  rank: number;
}
