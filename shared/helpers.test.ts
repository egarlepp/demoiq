import { describe, expect, it } from "vitest";
import { buildDemoSummary, formatDuration } from "./demo-summary";
import { kbScore, searchKb } from "./kb-search";
import { personalise } from "./personalise";

const kb = [
  { id: "1", productSlugs: ["auditor"], keywords: ["90 days", "retention", "how far back"], question: "Can you run reports over 90 days?", answer: "Yes" },
  { id: "2", productSlugs: [], keywords: ["price", "licensing", "cost"], question: "How is it licensed?", answer: "Per source" },
  { id: "3", productSlugs: ["epp"], keywords: ["mac", "linux"], question: "Mac support?", answer: "Yes" },
];

describe("searchKb", () => {
  it("ranks a direct keyword hit first", () => {
    const res = searchKb(kb, "auditor", "What's the data retention, how far back can we go?");
    expect(res[0]?.entry.id).toBe("1");
  });

  it("only searches entries for the product or for every product", () => {
    expect(searchKb(kb, "auditor", "does it run on mac and linux")).toEqual([]);
    expect(searchKb(kb, "epp", "what does licensing cost").map((m) => m.entry.id)).toEqual(["2"]);
  });

  it("scores empty and unrelated questions as zero", () => {
    expect(kbScore(kb[0]!, "")).toBe(0);
    expect(searchKb(kb, "auditor", "tell me a joke")).toEqual([]);
  });
});

describe("personalise", () => {
  it("names the prospect", () => {
    expect(personalise("We protect your environment and your Active Directory.", "Acme")).toBe(
      "We protect Acme's environment and Acme's Active Directory.",
    );
  });
  it("leaves text alone without a prospect", () => {
    expect(personalise("your environment", "  ")).toBe("your environment");
  });
});

describe("buildDemoSummary", () => {
  it("lists what happened", () => {
    const text = buildDemoSummary({
      productName: "Netwrix Auditor",
      prospectName: "Acme",
      date: new Date("2026-11-22T12:00:00Z"),
      durationSeconds: 1865,
      personaLabels: ["CISO"],
      painLabel: "Insider threat",
      discovery: [{ question: "Using a SIEM?", answer: "Yes" }],
      stepsShown: ["Intro", "Risk"],
      stepsSkipped: ["Optional deep dive"],
      competitorsMentioned: ["Varonis"],
      resonated: ["Risk Assessment"],
      nextStep: "POC or trial",
      notes: "Follow up Tuesday",
      stepNotes: [{ step: "Risk", note: "Loved the inactive users report" }],
    });
    expect(text).toContain("Duration: 31:05");
    expect(text).toContain("Next step agreed: POC or trial");
    expect(text).toContain("Steps skipped: Optional deep dive");
    expect(text).toContain("- Risk: Loved the inactive users report");
  });

  it("formats durations over an hour", () => {
    expect(formatDuration(3725)).toBe("1:02:05");
  });
});
