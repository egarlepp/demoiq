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
    const items = importItems([solution(1, "Netwrix Auditor", [{ id: 7, name: "Entra ID" }]), solution(2, "PingCastle")]);
    expect(items).toEqual([
      { ref: "component:1:7", kind: "component", solutionId: 1, family: "Netwrix Auditor", moduleLabel: "Entra ID", description: null },
      { ref: "solution:2", kind: "solution", solutionId: 2, family: "PingCastle", moduleLabel: null, description: "PingCastle description" },
    ]);
  });
});

describe("existingFor", () => {
  const products = [
    { slug: "entraid", name: "Netwrix Auditor — Entra ID", family: "Netwrix Auditor", moduleLabel: "Entra ID", criteriaiqRef: null },
    { slug: "pingcastle", name: "Netwrix PingCastle", family: "PingCastle", moduleLabel: null, criteriaiqRef: null },
    { slug: "linked", name: "Linked", family: "Other", moduleLabel: null, criteriaiqRef: "solution:9" },
  ];
  const [entra, ping] = importItems([solution(1, "Netwrix Auditor", [{ id: 7, name: "entra id" }]), solution(2, "PingCastle")]);
  it("finds the linked solution first, else the same names", () => {
    expect(existingFor(entra!, products)).toBe("entraid");
    expect(existingFor(ping!, products)).toBe("pingcastle");
    expect(existingFor({ ...ping!, ref: "solution:9", family: "Nothing like it" }, products)).toBe("linked");
    const enterprise = { ...products[1]!, name: "Netwrix PingCastle Enterprise", family: "Netwrix PingCastle Enterprise — AD Security" };
    expect(existingFor({ ...ping!, family: "Netwrix PingCastle" }, [enterprise])).toBe("pingcastle");
  });
  it("doesn't guess when nothing or two match", () => {
    expect(existingFor({ ...entra!, moduleLabel: "SharePoint" }, products)).toBeNull();
    expect(existingFor(ping!, [...products, { ...products[1]!, slug: "pingcastle-2" }])).toBeNull();
  });
});

describe("names and slugs", () => {
  it("names a component after its solution", () => {
    expect(importName({ family: "Netwrix Auditor", moduleLabel: "Entra ID" })).toBe("Netwrix Auditor — Entra ID");
    expect(importName({ family: "PingCastle", moduleLabel: null })).toBe("PingCastle");
  });
  it("makes a free, valid slug", () => {
    expect(importSlug({ family: "Netwrix Auditor", moduleLabel: "File Servers & AD" }, new Set())).toBe(
      "netwrix-auditor-file-servers-ad",
    );
    expect(importSlug({ family: "PingCastle", moduleLabel: null }, new Set(["pingcastle", "pingcastle-2"]))).toBe("pingcastle-3");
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
