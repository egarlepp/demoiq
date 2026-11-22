import { describe, expect, it } from "vitest";
import { seedContentSchema } from "../shared/seed-content";
import { decodeEntities, legacyHtmlToSeed, legacyKbProducts, parseDurationMinutes, readPills } from "./legacy-html";

const FIXTURE = `<!doctype html><html><body>
<select id="prod-sel" onchange="handleProductChange()">
  <option value="alpha">Alpha &#8212; Suite</option>
  <option value="fam-group">Family</option>
</select>
<div class="auditor-sub-pills" id="auditor-module-pills">
  <div class="sub-pill on" data-v="beta">Beta &amp; Co</div>
  <div class="sub-pill" data-v="gamma">Gamma</div>
</div>
<div class="pill-group" id="pain-pills">
  <div class="pill on" data-v="visibility">Lack of visibility</div>
</div>
<div class="pill-group" id="persona-pills">
  <div class="pill on" data-v="ciso">CISO</div>
  <div class="pill" data-v="cfo">CFO</div>
</div>
<div id="other"><div class="pill" data-v="not-a-persona">Nope</div></div>
<script>
const SCRIPTS = {
  alpha: { name: "Alpha", tagline: "T", closingQ: "Close?", resonated: ["A"], objections: [{ q: "Q1", a: "A1" }],
    steps: [{ title: "Intro", duration: "3 min", talk: ["hi"], doSteps: [{ action: "Open", nav: "Nav" }], points: ["p"], why: "w", checkin: "c" }] },
  beta: { name: "Beta", steps: [{ title: "Only", duration: "5 min", optional: true }] },
  gamma: { name: "Gamma", steps: [] },
};
const QA_KB = [
  { products: ["all"], keywords: ["k"], q: "General?", a: "Yes" },
  { products: ["beta"], keywords: [], q: "Beta?", a: "Sure" },
];
const DISCOVERY = { alpha: [{ q: "Q?", hint: "h", opts: ["x", "y"], impacts: { x: { type: "warn", text: "careful" } } }] };
const COMPETITORS = { alpha: [{ id: "rival", label: "Rival", points: [{ h: "H", s: "S" }] }] };
document.addEventListener("DOMContentLoaded", () => { throw new Error("must not run"); });
</script></body></html>`;

describe("legacy HTML conversion", () => {
  const seed = legacyHtmlToSeed(FIXTURE, "fixture.html");

  it("produces content that passes the seed schema", () => {
    expect(() => seedContentSchema.parse(seed)).not.toThrow();
  });

  it("maps products, families and modules in select order", () => {
    expect(seed.products.map((p) => [p.slug, p.family, p.moduleLabel])).toEqual([
      ["alpha", "Alpha — Suite", null],
      ["beta", "Family", "Beta & Co"],
      ["gamma", "Family", "Gamma"],
    ]);
  });

  it("converts steps, discovery impacts, objections and competitors", () => {
    const alpha = seed.products[0]!;
    expect(alpha.steps[0]).toMatchObject({ durationMinutes: 3, optional: false, keyPoints: ["p"], checkIn: "c" });
    expect(alpha.steps[0]!.doSteps[0]).toEqual({ action: "Open", nav: "Nav", tip: "" });
    expect(alpha.discovery[0]!.options).toEqual([
      { label: "x", impactType: "warn", impactText: "careful" },
      { label: "y", impactType: "info", impactText: "" },
    ]);
    expect(alpha.objections).toEqual([{ question: "Q1", answer: "A1" }]);
    expect(alpha.competitors).toEqual([{ key: "rival", label: "Rival", points: [{ headline: "H", detail: "S" }] }]);
    expect(seed.products[1]!.steps[0]!.optional).toBe(true);
  });

  it("reads only the pills inside the named container", () => {
    expect(seed.personas.map((p) => p.slug)).toEqual(["ciso", "cfo"]);
    expect(seed.pains).toEqual([{ slug: "visibility", label: "Lack of visibility", productSlugs: [] }]);
    expect(seed.personas[0]).toEqual({ slug: "ciso", label: "CISO", group: "Security" });
    expect(() => readPills(FIXTURE, "missing")).toThrow("not found");
  });

  it("maps KB product tags", () => {
    expect(seed.kb.map((k) => k.productSlugs)).toEqual([[], ["beta"]]);
    expect(legacyKbProducts(["auditor"])).toEqual(["auditor", "entraid"]);
    expect(legacyKbProducts([])).toEqual([]);
  });

  it("fails loudly on input it cannot read", () => {
    expect(() => legacyHtmlToSeed("<html></html>", "x")).toThrow(/No inline <script>/);
    expect(() => parseDurationMinutes("soon")).toThrow(/Unrecognised/);
  });

  it("decodes HTML entities", () => {
    expect(decodeEntities("A &amp; B &#8212; C &#x2713;")).toBe("A & B — C ✓");
  });
});
