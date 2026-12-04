import express, { type RequestHandler } from "express";
import lusca from "lusca";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { trimTrailingSlashes } from "@shared/strings";
import { CSRF_OPTIONS, csrfErrorHandler, csrfTokenRoute, requireSameOrigin } from "./auth/csrf";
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

describe("CSRF token check", () => {
  /**
   * Stands in for express-session without cookies: each test client names itself in `X-Test-Client` and gets its own
   * session object, with the one method the routes here use (regenerate).
   */
  const fakeSessions = (): RequestHandler => {
    const sessions = new Map<string, Record<string, unknown>>();
    return (req, _res, next) => {
      const id = req.get("x-test-client") ?? "anonymous";
      const data = sessions.get(id) ?? {};
      sessions.set(id, data);
      const regenerate = (done: (err?: unknown) => void) => {
        sessions.set(id, {});
        done();
      };
      Object.assign(req, { session: Object.assign(data, { regenerate }) });
      next();
    };
  };

  const app = () => {
    const a = express();
    a.use(express.json());
    a.use(fakeSessions());
    a.use(lusca.csrf(CSRF_OPTIONS));
    a.use(csrfErrorHandler);
    a.get("/csrf", csrfTokenRoute);
    a.get("/x", (_req, res) => res.json({ ok: true }));
    a.post("/x", (_req, res) => res.json({ ok: true }));
    a.post("/rotate", (req, res, next) => req.session.regenerate((err) => (err ? next(err) : res.json({ ok: true }))));
    a.use(errorHandler);
    return a;
  };

  /** A test browser: every request carries its own client id, plus whatever headers the test adds. */
  const client = (a: ReturnType<typeof app>, id: string) => {
    const agent = request.agent(a);
    agent.set("X-Test-Client", id);
    return agent;
  };

  it("lets safe requests through without a token and without creating a secret", async () => {
    const a = app();
    expect((await client(a, "one").get("/x")).status).toBe(200);
    // No secret was made by that GET, so no token from any other source can match.
    expect((await client(a, "one").post("/x").set("X-CSRF-Token", "a.b")).status).toBe(403);
  });

  it("refuses a state-changing request with no token, a forged token, or another session's token", async () => {
    const a = app();
    const missing = await request(a).post("/x");
    expect(missing.status).toBe(403);
    expect(missing.body.error.code).toBe("csrf_invalid");

    const agent = client(a, "main");
    const { token } = (await agent.get("/csrf")).body.data as { token: string };
    expect((await agent.post("/x").set("X-CSRF-Token", "forged.token")).status).toBe(403);
    expect((await agent.post("/x").set("X-CSRF-Token", `${token}x`)).status).toBe(403);
    expect((await agent.post("/x")).status).toBe(403);

    const other = client(a, "other");
    await other.get("/csrf");
    expect((await other.post("/x").set("X-CSRF-Token", token)).status).toBe(403);
  });

  it("accepts the session's own token, fresh on every fetch", async () => {
    const agent = client(app(), "main");
    const first = (await agent.get("/csrf")).body.data.token as string;
    const second = (await agent.get("/csrf")).body.data.token as string;
    expect(first).not.toBe(second);
    expect((await agent.post("/x").set("X-CSRF-Token", first)).status).toBe(200);
    expect((await agent.post("/x").set("X-CSRF-Token", second)).status).toBe(200);
  });

  it("invalidates tokens when the session is regenerated (sign-in)", async () => {
    const agent = client(app(), "main");
    const token = (await agent.get("/csrf")).body.data.token as string;
    expect((await agent.post("/rotate").set("X-CSRF-Token", token)).status).toBe(200);
    expect((await agent.post("/x").set("X-CSRF-Token", token)).status).toBe(403);
    const fresh = (await agent.get("/csrf")).body.data.token as string;
    expect((await agent.post("/x").set("X-CSRF-Token", fresh)).status).toBe(200);
  });
});
