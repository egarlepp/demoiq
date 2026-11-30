import { describe, expect, it } from "vitest";
import { existingFor, importItems, importName, importSlug, isImportRef } from "./integrations/criteriaiq-import";

const solution = (id: number, name: string, components: { id: number; name: string }[] = []) => ({
  id,
  name,
  iconName: null,
  graphicUrl: null,
  solutionType: null,
  description: `${name} description`,
  components: components.map((c) => ({ ...c, description: null })),
});

describe("importItems", () => {
  it("turns components into DemoIQ components, and solutions without any into DemoIQ solutions", () => {
    const items = importItems([solution(1, "Acme Insight", [{ id: 7, name: "Entra ID" }]), solution(2, "Posture")]);
    expect(items).toEqual([
      { ref: "component:1:7", kind: "component", solutionId: 1, family: "Acme Insight", moduleLabel: "Entra ID", description: null },
      { ref: "solution:2", kind: "solution", solutionId: 2, family: "Posture", moduleLabel: null, description: "Posture description" },
    ]);
  });
});

describe("existingFor", () => {
  const products = [
    { slug: "entraid", name: "Acme Insight — Entra ID", family: "Acme Insight", moduleLabel: "Entra ID", criteriaiqRef: null },
    { slug: "posture", name: "Acme Posture", family: "Posture", moduleLabel: null, criteriaiqRef: null },
    { slug: "linked", name: "Linked", family: "Other", moduleLabel: null, criteriaiqRef: "solution:9" },
  ];
  const [entra, ping] = importItems([solution(1, "Acme Insight", [{ id: 7, name: "entra id" }]), solution(2, "Posture")]);
  it("finds the linked solution first, else the same names", () => {
    expect(existingFor(entra!, products)).toBe("entraid");
    expect(existingFor(ping!, products)).toBe("posture");
    expect(existingFor({ ...ping!, ref: "solution:9", family: "Nothing like it" }, products)).toBe("linked");
    const enterprise = { ...products[1]!, name: "Acme Posture Enterprise", family: "Acme Posture Enterprise — AD Security" };
    expect(existingFor({ ...ping!, family: "Acme Posture" }, [enterprise])).toBe("posture");
  });
  it("doesn't guess when nothing or two match", () => {
    expect(existingFor({ ...entra!, moduleLabel: "SharePoint" }, products)).toBeNull();
    expect(existingFor(ping!, [...products, { ...products[1]!, slug: "posture-2" }])).toBeNull();
  });
});

describe("names and slugs", () => {
  it("names a component after its solution", () => {
    expect(importName({ family: "Acme Insight", moduleLabel: "Entra ID" })).toBe("Acme Insight — Entra ID");
    expect(importName({ family: "Posture", moduleLabel: null })).toBe("Posture");
  });
  it("makes a free, valid slug", () => {
    expect(importSlug({ family: "Acme Insight", moduleLabel: "File Servers & AD" }, new Set())).toBe(
      "acme-insight-file-servers-ad",
    );
    expect(importSlug({ family: "Posture", moduleLabel: null }, new Set(["posture", "posture-2"]))).toBe("posture-3");
    expect(importSlug({ family: "!!!", moduleLabel: null }, new Set())).toBe("solution");
    expect(importSlug({ family: "x".repeat(100), moduleLabel: null }, new Set())).toMatch(/^[a-z0-9][a-z0-9-]{0,62}$/);
  });
  it("accepts only CriteriaIQ item refs", () => {
    expect(isImportRef("solution:12")).toBe(true);
    expect(isImportRef("component:1:2")).toBe(true);
    expect(isImportRef("component:1")).toBe(false);
    expect(isImportRef("solution:1; drop")).toBe(false);
  });
});
