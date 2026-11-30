import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { trimTrailingSlashes } from "@shared/strings";
import { requireSameOrigin } from "./auth/csrf";
import { decodeBasicEntities } from "./docs/extract";
import { errorHandler } from "./lib/http";

describe("trimTrailingSlashes", () => {
  it("removes only trailing slashes", () => {
    expect(trimTrailingSlashes("https://a.example/x///")).toBe("https://a.example/x");
    expect(trimTrailingSlashes("https://a.example")).toBe("https://a.example");
    expect(trimTrailingSlashes("///")).toBe("");
    expect(trimTrailingSlashes("")).toBe("");
  });

  it("stays linear on a long run of slashes", () => {
    const input = `${"/".repeat(200_000)}x`;
    const start = performance.now();
    expect(trimTrailingSlashes(input)).toBe(input);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe("decodeBasicEntities", () => {
  it("decodes each entity once", () => {
    expect(decodeBasicEntities("a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;&nbsp;f")).toBe(`a & b <c> "d" 'e' f`);
    expect(decodeBasicEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
  });
});

describe("requireSameOrigin", () => {
  const app = (publicUrl?: string) => {
    const a = express();
    a.use(requireSameOrigin(publicUrl));
    a.all("/x", (_req, res) => res.json({ ok: true }));
    a.use(errorHandler);
    return a;
  };

  it("lets safe methods and non-browser clients through", async () => {
    expect((await request(app()).get("/x").set("Origin", "https://evil.example")).status).toBe(200);
    expect((await request(app()).post("/x")).status).toBe(200);
  });

  it("accepts same-origin browser requests", async () => {
    expect((await request(app()).post("/x").set("Sec-Fetch-Site", "same-origin").set("Origin", "https://evil.example")).status).toBe(200);
    const res = await request(app()).post("/x").set("Host", "demoiq.example.com").set("Origin", "http://demoiq.example.com");
    expect(res.status).toBe(200);
    expect((await request(app("https://demoiq.example.com/")).post("/x").set("Origin", "https://demoiq.example.com")).status).toBe(200);
  });

  it("refuses cross-site browser requests", async () => {
    const res = await request(app()).post("/x").set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("cross_site_request");
    expect((await request(app()).delete("/x").set("Sec-Fetch-Site", "cross-site")).status).toBe(403);
    expect((await request(app()).put("/x").set("Origin", "null")).status).toBe(403);
    expect((await request(app("https://demoiq.example.com")).post("/x").set("Origin", "https://other.example.com")).status).toBe(403);
  });
});
