import { createHash } from "node:crypto";
import { parse, type HTMLElement, type Node } from "node-html-parser";

/** A heading-delimited part of a document: what search returns and AI answers cite. */

const BASIC_ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

/**
 * Decodes the common HTML entities in one pass, so "&amp;lt;" stays the literal text "&lt;" instead of being decoded
 * twice into "<" (CodeQL js/double-escaping).
 */
export function decodeBasicEntities(text: string): string {
  return text.replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_m, name: string) => BASIC_ENTITIES[name] ?? _m);
}

export interface Section {
  heading: string;
  text: string;
}

export interface ExtractedDoc {
  title: string;
  sections: Section[];
}

/** Sections longer than this are split at paragraph boundaries. */
const MAX_SECTION_CHARS = 2400;
/** Sections shorter than this are folded into the next one, so search hits carry context. */
const MIN_SECTION_CHARS = 200;

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

function cleanInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links keep their text
    .replace(/<[^>]+>/g, " ") // stray HTML / JSX tags
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Splits text into sections at headings ("#", "##", "###"), then evens out their sizes. */
export function splitSections(lines: string[], fallbackHeading: string): Section[] {
  const raw: Section[] = [];
  let heading = fallbackHeading;
  let buf: string[] = [];
  const flush = () => {
    const text = buf
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text) raw.push({ heading, text });
    buf = [];
  };
  for (const line of lines) {
    const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      flush();
      heading = cleanInline(m[2]!);
    } else {
      buf.push(line);
    }
  }
  flush();

  const merged: Section[] = [];
  for (const s of raw) {
    const prev = merged.at(-1);
    if (prev && prev.text.length < MIN_SECTION_CHARS && prev.text.length + s.text.length < MAX_SECTION_CHARS) {
      prev.text = `${prev.text}\n\n${s.heading}\n${s.text}`;
    } else {
      merged.push({ ...s });
    }
  }

  const out: Section[] = [];
  for (const s of merged) {
    if (s.text.length <= MAX_SECTION_CHARS) {
      out.push(s);
      continue;
    }
    let part = "";
    for (const para of s.text.split(/\n\n+/)) {
      if (part && part.length + para.length + 2 > MAX_SECTION_CHARS) {
        out.push({ heading: s.heading, text: part });
        part = "";
      }
      // A single paragraph over the limit is cut hard.
      for (let i = 0; i < para.length; i += MAX_SECTION_CHARS) {
        const piece = para.slice(i, i + MAX_SECTION_CHARS);
        part = part ? `${part}\n\n${piece}` : piece;
        if (part.length >= MAX_SECTION_CHARS) {
          out.push({ heading: s.heading, text: part });
          part = "";
        }
      }
    }
    if (part) out.push({ heading: s.heading, text: part });
  }
  return out;
}

function frontmatterValue(frontmatter: string, key: string): string {
  const m = new RegExp(`^${key}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(frontmatter);
  return m ? m[1]!.trim() : "";
}

/** Markdown / MDX to plain sections. Front matter, MDX imports and JSX tags are dropped. */
export function extractMarkdown(source: string, fileName: string): ExtractedDoc {
  let body = source.replace(/^﻿/, "");
  let frontmatter = "";
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(body);
  if (fm) {
    frontmatter = fm[1]!;
    body = body.slice(fm[0].length);
  }
  const lines: string[] = [];
  let inFence = false;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, "");
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      lines.push(line);
      continue;
    }
    if (/^\s*(import|export)\s.+(from\s+['"].+['"]|=).*;?$/.test(line)) continue; // MDX imports/exports
    if (/^\s*:::/.test(line)) continue; // admonition fences, keep their content
    if (/^\s*<\/?[A-Za-z][^>]*>\s*$/.test(line)) continue; // a line that is only a tag
    if (/^\s*\|?\s*:?-{3,}/.test(line)) continue; // table separator rows
    lines.push(line.startsWith("#") ? line : cleanInline(line.replace(/^\s*[-*+]\s+/, "- ").replace(/\|/g, " ")));
  }
  const h1 = lines.find((l) => /^#\s+/.test(l));
  const title =
    frontmatterValue(frontmatter, "title") ||
    (h1 ? cleanInline(h1.replace(/^#\s+/, "")) : "") ||
    frontmatterValue(frontmatter, "sidebar_label") ||
    fileName.replace(/\.(mdx?|markdown)$/i, "").replace(/[-_]+/g, " ");
  return { title: title.slice(0, 500), sections: splitSections(lines, title) };
}

const DROP =
  "script,style,noscript,template,svg,iframe,form,nav,header,footer,aside,button,[role=navigation],[role=banner],[role=contentinfo],[aria-hidden=true]";
const BLOCK = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "MAIN",
  "LI",
  "UL",
  "OL",
  "TABLE",
  "TR",
  "PRE",
  "BLOCKQUOTE",
  "DL",
  "DT",
  "DD",
  "BR",
  "HR",
  "FIGURE",
  "FIGCAPTION",
  "TD",
  "TH",
]);

/** HTML page to plain sections, from <main>/<article> when the page has one. */
export function extractHtml(
  html: string,
  url: string,
): ExtractedDoc & {
  links: string[];
  canonical: string | null;
  noindex: boolean;
} {
  const root = parse(html, {
    blockTextElements: {
      script: false,
      style: false,
      noscript: false,
      pre: true,
    },
  });
  const pageTitle = root.querySelector("title")?.text.trim() ?? "";
  const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null;
  const robots = root.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "";
  const links = root
    .querySelectorAll("a[href]")
    .map((a) => a.getAttribute("href") ?? "")
    .filter(Boolean);

  const content: HTMLElement =
    root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("[role=main]") ?? root.querySelector("body") ?? root;
  content.querySelectorAll(DROP).forEach((n) => n.remove());

  const lines: string[] = [];
  let current = "";
  const push = () => {
    const t = current.replace(/\s+/g, " ").trim();
    if (t) lines.push(t);
    current = "";
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      current += ` ${decodeBasicEntities(node.rawText)}`;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    const h = /^H([1-6])$/.exec(tag);
    if (h) {
      push();
      const level = Math.min(Number(h[1]), 3);
      const text = el.text
        .replace(/\s+/g, " ")
        .replace(/[#¶]\s*$/, "")
        .trim();
      if (text) lines.push(`${"#".repeat(level)} ${text}`);
      return;
    }
    if (tag === "PRE") {
      push();
      lines.push(el.text.trim());
      return;
    }
    const block = BLOCK.has(tag);
    if (block) push();
    if (tag === "LI") current += "- ";
    el.childNodes.forEach(walk);
    if (block) push();
  };
  walk(content);
  push();

  const h1 = lines.find((l) => l.startsWith("# "));
  const title = (h1 ? h1.slice(2) : "") || pageTitle.split(/\s[|–-]\s/)[0]!.trim() || url;
  return {
    title: title.slice(0, 500),
    sections: splitSections(lines, title),
    links,
    canonical,
    noindex: /noindex/i.test(robots),
  };
}
