import { describe, expect, it } from "vitest";
import { loadEnv } from "./env";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  SESSION_SECRET: "x".repeat(32),
  ENCRYPTION_KEY: "ab".repeat(32),
};

describe("loadEnv", () => {
  it("accepts a minimal valid environment and applies defaults", () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(5000);
    expect(env.ENCRYPTION_KEY).toHaveLength(32);
    expect(env.SEED_ON_FIRST_START).toBe(true);
  });

  it("accepts a base64 encryption key", () => {
    expect(loadEnv({ ...base, ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") }).ENCRYPTION_KEY).toHaveLength(32);
  });

  it("reports every problem at once", () => {
    expect(() => loadEnv({ ...base, SESSION_SECRET: "short", ENCRYPTION_KEY: "abcd" })).toThrow(/SESSION_SECRET[\s\S]*ENCRYPTION_KEY/);
  });

  it("requires bootstrap email and password together", () => {
    expect(() => loadEnv({ ...base, BOOTSTRAP_ADMIN_EMAIL: "a@b.co" })).toThrow(/must be set together/);
    expect(() => loadEnv({ ...base, BOOTSTRAP_ADMIN_EMAIL: "a@b.co", BOOTSTRAP_ADMIN_PASSWORD: "short" })).toThrow();
  });

  it("treats empty bootstrap values as unset (docker-compose passes empty strings)", () => {
    const env = loadEnv({ ...base, BOOTSTRAP_ADMIN_EMAIL: "", BOOTSTRAP_ADMIN_PASSWORD: "" });
    expect(env.BOOTSTRAP_ADMIN_EMAIL).toBeUndefined();
  });
});
