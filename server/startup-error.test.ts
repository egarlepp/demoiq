import { describe, expect, it } from "vitest";
import { ConfigError } from "./env";
import { EncryptionKeyChangedError } from "./key-check";
import { DataDirError } from "./secrets";
import { describeStartupError, startupErrorHtml } from "./startup-error";

describe("describeStartupError", () => {
  it("points a missing DATABASE_URL at the compose file, and doesn't retry", () => {
    const p = describeStartupError(new ConfigError(["DATABASE_URL: is missing or not a postgres:// URL"]));
    expect(p.title).toMatch(/no database/);
    expect(p.fix.join(" ")).toMatch(/docker-compose\.yml/);
    expect(p.retry).toBe(false);
  });

  it("retries while Postgres isn't answering", () => {
    const err = Object.assign(new Error("connect ECONNREFUSED 10.0.0.2:5432"), {
      code: "ECONNREFUSED",
    });
    expect(describeStartupError(err)).toMatchObject({
      title: "DemoIQ can't reach its database",
      retry: true,
    });
  });

  it("explains a lost encryption key and the two ways out", () => {
    const p = describeStartupError(new EncryptionKeyChangedError(3));
    expect(p.details[0]).toMatch(/3 API key/);
    expect(p.fix.join(" ")).toMatch(/ACCEPT_NEW_ENCRYPTION_KEY=true/);
    expect(p.retry).toBe(false);
  });

  it("covers an unwritable data folder", () => {
    expect(describeStartupError(new DataDirError("/data", "can't write secrets.json")).fix[0]).toMatch(/\/data/);
  });
});

describe("startupErrorHtml", () => {
  it("escapes what it shows", () => {
    const html = startupErrorHtml({
      title: "<b>x</b>",
      details: ["a & b"],
      items: ['K: "v"'],
      fix: ["<script>"],
      retry: false,
    });
    expect(html).not.toContain("<b>x</b>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("a &#38; b");
  });
});
