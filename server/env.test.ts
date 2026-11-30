import { describe, expect, it } from "vitest";
import { ConfigError, loadEnv } from "./env";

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

  it("needs nothing but DATABASE_URL and the secrets; everything else has a default", () => {
    const env = loadEnv(base);
    expect(env.PUBLIC_APP_URL).toBeUndefined();
    expect(env.TRUST_PROXY).toBe(1);
    expect(env.SSO_DISABLE).toBe(false);
    expect(env.ACCEPT_NEW_ENCRYPTION_KEY).toBe(false);
  });

  it("treats empty values as unset (docker-compose passes empty strings)", () => {
    const env = loadEnv({ ...base, PUBLIC_APP_URL: "", TRUST_PROXY: "", SETUP_TOKEN: "", SSO_DISABLE: "", SEED_ON_FIRST_START: "" });
    expect(env.PUBLIC_APP_URL).toBeUndefined();
    expect(env.TRUST_PROXY).toBe(1);
    expect(env.SETUP_TOKEN).toBeUndefined();
    expect(env.SEED_ON_FIRST_START).toBe(true);
  });

  it("names a missing DATABASE_URL in the error", () => {
    const { DATABASE_URL: _omit, ...rest } = base;
    expect(() => loadEnv(rest)).toThrow(ConfigError);
    expect(() => loadEnv(rest)).toThrow(/DATABASE_URL/);
  });
});
