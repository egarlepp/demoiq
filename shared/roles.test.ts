import { describe, expect, it } from "vitest";
import { isRole, roleAtLeast } from "./roles";

describe("roles", () => {
  it("orders rep < se < admin", () => {
    expect(roleAtLeast("admin", "se")).toBe(true);
    expect(roleAtLeast("se", "se")).toBe(true);
    expect(roleAtLeast("rep", "se")).toBe(false);
    expect(roleAtLeast("se", "admin")).toBe(false);
  });

  it("recognises only known roles", () => {
    expect(isRole("se")).toBe(true);
    expect(isRole("owner")).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});
