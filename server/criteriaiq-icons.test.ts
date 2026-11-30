import { describe, expect, it } from "vitest";
import { fetchSolutionGraphic, lucideKebab, matchSolution } from "./integrations/criteriaiq-icons";

const sol = (id: number, name: string) => ({ id, name, iconName: null, graphicUrl: null, solutionType: null, description: null, components: [] });

describe("lucideKebab", () => {
  it("turns CriteriaIQ's PascalCase names into lucide's kebab-case", () => {
    expect(lucideKebab("ShieldCheck")).toBe("shield-check");
    expect(lucideKebab("Building2")).toBe("building-2");
    expect(lucideKebab("Grid3x3")).toBe("grid-3x3");
    expect(lucideKebab("shield-check")).toBe("shield-check");
    expect(lucideKebab("ShieldCheckIcon")).toBe("shield-check");
    expect(lucideKebab("NotARealIcon")).toBeNull();
    expect(lucideKebab("Bad Name!")).toBeNull();
    expect(lucideKebab(null)).toBeNull();
  });
});

describe("matchSolution", () => {
  const auditorEntra = { name: "Acme Insight — Entra ID", family: "Acme Insight", moduleLabel: "Entra ID" };
  it("prefers an exact name, then the longest contained name", () => {
    expect(matchSolution(auditorEntra, [sol(1, "Acme Insight"), sol(2, "Acme Insight for Entra ID")])).toBe(2);
    expect(matchSolution(auditorEntra, [sol(1, "Acme Insight"), sol(2, "Acme Insight for SharePoint")])).toBe(1);
    expect(matchSolution(auditorEntra, [sol(1, "Auditor"), sol(2, "Acme Insight — Entra ID")])).toBe(2);
    expect(matchSolution(auditorEntra, [sol(1, "Auditor"), sol(2, "Acme Insight")])).toBe(2);
  });
  it("gives no match when nothing fits or two tie", () => {
    expect(matchSolution(auditorEntra, [sol(1, "Posture")])).toBeNull();
    expect(matchSolution(auditorEntra, [sol(1, "Auditor"), sol(2, "auditor!")])).toBeNull();
  });
});

describe("fetchSolutionGraphic", () => {
  const cfg = { baseUrl: "https://ciq.example.com", apiKey: "k".repeat(20) };
  it("only fetches CriteriaIQ's own solution icon files", async () => {
    await expect(fetchSolutionGraphic(cfg, "https://evil.example.com/api/files/system/solution-icons/a.png")).rejects.toThrow(
      /isn't one of CriteriaIQ's solution icons/,
    );
    await expect(fetchSolutionGraphic(cfg, "/api/files/accounts/6/documents/a.pdf")).rejects.toThrow(
      /isn't one of CriteriaIQ's solution icons/,
    );
  });
});
