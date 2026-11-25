import { describe, expect, it } from "vitest";
import { buildDemoPlan, guessStepRole, type PlanStepInput, type StepRole } from "./demo-plan";

let n = 0;
const step = (productSlug: string, position: number, durationMinutes: number, role: StepRole = "core", optional = false): PlanStepInput => ({
  id: `s${++n}`,
  productSlug,
  position,
  title: `${productSlug}-${position}`,
  durationMinutes,
  optional,
  role,
});

// Two components, each with an opening, three main steps and a closing.
const a = [step("a", 0, 3, "opening"), step("a", 1, 5), step("a", 2, 5), step("a", 3, 4, "core", true), step("a", 4, 3, "closing")];
const b = [step("b", 0, 3, "opening"), step("b", 1, 4), step("b", 2, 6), step("b", 3, 5), step("b", 4, 2, "closing")];
const titles = (steps: PlanStepInput[]) => steps.map((s) => s.title);

describe("buildDemoPlan", () => {
  it("runs one solution as is when there's no meeting length", () => {
    const plan = buildDemoPlan(["a"], a, null);
    expect(titles(plan.steps)).toEqual(["a-0", "a-1", "a-2", "a-3", "a-4"]);
    expect(plan.cut).toEqual([]);
    expect(plan).toMatchObject({ budgetMinutes: null, reserveMinutes: 0, plannedMinutes: 20 });
  });

  it("uses one opening and one closing, from the first solution picked", () => {
    const plan = buildDemoPlan(["b", "a"], [...a, ...b], null);
    expect(titles(plan.steps)).toEqual(["b-0", "b-1", "b-2", "b-3", "a-1", "a-2", "a-3", "b-4"]);
    expect(plan.cut.map((c) => [c.step.title, c.reason])).toEqual([
      ["a-0", "duplicate"],
      ["a-4", "duplicate"],
    ]);
  });

  it("fits the meeting: keeps time for discovery, required steps first, solutions taking turns", () => {
    // 30 min meeting: 25 min for steps, 6 of them on the opening and closing. Turns: a-1 (11), b-1 (15),
    // a-2 (20), b-2 would make 26 so it's left out, b-3 (25). The optional a-3 no longer fits.
    const plan = buildDemoPlan(["a", "b"], [...a, ...b], 30);
    expect(plan).toMatchObject({ meetingMinutes: 30, reserveMinutes: 5, budgetMinutes: 25, plannedMinutes: 25 });
    expect(titles(plan.steps)).toEqual(["a-0", "a-1", "a-2", "b-1", "b-3", "a-4"]);
    expect(plan.cut.filter((c) => c.reason === "time").map((c) => c.step.title)).toEqual(["a-3", "b-2"]);
  });

  it("gives every solution its first steps before any gets its last", () => {
    const plan = buildDemoPlan(["a", "b"], [...a, ...b], 30);
    expect(plan.steps.some((s) => s.productSlug === "b" && s.role === "core")).toBe(true);
  });

  it("keeps everything when the meeting is long enough", () => {
    const plan = buildDemoPlan(["a", "b"], [...a, ...b], 120);
    expect(plan.cut.filter((c) => c.reason === "time")).toEqual([]);
    expect(plan.plannedMinutes).toBe(3 + 5 + 5 + 4 + 4 + 6 + 5 + 3);
  });

  it("drops optional steps before required ones", () => {
    const plan = buildDemoPlan(["a"], a, 30);
    expect(plan.cut).toEqual([]);
    const tight = buildDemoPlan(["a"], [...a, step("a", 5, 6)], 30);
    expect(tight.cut.map((c) => c.step.title)).toEqual(["a-3"]);
  });
});

describe("guessStepRole", () => {
  it("opens with the first step and closes with a closing-sounding last step", () => {
    expect(guessStepRole(0, 5, "Introduction")).toBe("opening");
    expect(guessStepRole(4, 5, "Close and Next Steps")).toBe("closing");
    expect(guessStepRole(4, 5, "Agent Monitoring and Wrap-Up")).toBe("closing");
    expect(guessStepRole(4, 5, "Reports")).toBe("core");
    expect(guessStepRole(0, 1, "Only step")).toBe("core");
  });
});
