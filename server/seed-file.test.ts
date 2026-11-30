import { describe, expect, it } from "vitest";
import { readSeedFile } from "./content/seed-file";

describe("shipped seed content", () => {
  it("holds only the starter roles", async () => {
    const seed = await readSeedFile();
    expect(seed.personas.length).toBeGreaterThan(0);
    expect(seed.pains).toEqual([]);
    expect(seed.products).toEqual([]);
    expect(seed.kb).toEqual([]);
  });
});
