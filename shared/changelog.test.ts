import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHANGELOG, CHANGELOG_CATEGORIES, compareVersions, groupChangelogItems } from "./changelog";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

describe("CHANGELOG", () => {
  it("starts with the version in package.json", () => {
    expect(CHANGELOG[0]?.version).toBe(pkg.version);
  });
  it("lists releases newest first, each once", () => {
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(compareVersions(CHANGELOG[i - 1]!.version, CHANGELOG[i]!.version)).toBeGreaterThan(0);
      expect(CHANGELOG[i - 1]!.date >= CHANGELOG[i]!.date).toBe(true);
    }
  });
  it("gives every release a date and 1–4 categorised bullets", () => {
    for (const e of CHANGELOG) {
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.highlights.length).toBeGreaterThanOrEqual(1);
      expect(e.highlights.length).toBeLessThanOrEqual(4);
      for (const h of e.highlights) {
        expect(CHANGELOG_CATEGORIES).toContain(h.category);
        expect(h.text.trim()).not.toBe("");
      }
    }
  });
});

describe("helpers", () => {
  it("compares versions by number", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.2.1", "0.2.10")).toBeLessThan(0);
    expect(compareVersions("v1.0.0", "1.0.0")).toBeNull();
  });
  it("groups bullets in category order", () => {
    const groups = groupChangelogItems([
      { category: "fix", text: "a" },
      { category: "feature", text: "b" },
      { category: "fix", text: "c" },
    ]);
    expect(groups.map((g) => [g.category, g.items.map((i) => i.text)])).toEqual([
      ["feature", ["b"]],
      ["fix", ["a", "c"]],
    ]);
  });
});
