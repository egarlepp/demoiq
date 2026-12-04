import request from "supertest";

type AppLike = Parameters<typeof request.agent>[0];
export type Agent = ReturnType<typeof request.agent>;

/**
 * Gives an agent its session's CSRF token, sent on every later request. Call it again after anything that replaces
 * the session (sign-in, setup, SSO): the old token stops working then, as it does in the browser.
 */
export async function withCsrf<A extends Agent>(agent: A): Promise<A> {
  const res = await agent.get("/api/auth/csrf");
  if (res.status !== 200) throw new Error(`GET /api/auth/csrf answered ${res.status}`);
  agent.set("X-CSRF-Token", (res.body as { data: { token: string } }).data.token);
  return agent;
}

/** A fresh cookie-keeping agent that already holds a CSRF token. */
export function csrfAgent(app: AppLike): Promise<Agent> {
  return withCsrf(request.agent(app));
}
