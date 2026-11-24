import connectPgSimple from "connect-pg-simple";
import session from "express-session";
import type pg from "pg";
import type { RequestHandler } from "express";

export const SESSION_COOKIE = "demoiq.sid";
const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

export function createSessionMiddleware(opts: { pool: pg.Pool; secret: string; secureCookies: boolean | "auto" }): RequestHandler {
  const PgStore = connectPgSimple(session);
  return session({
    name: SESSION_COOKIE,
    store: new PgStore({ pool: opts.pool, tableName: "user_sessions", createTableIfMissing: true }),
    secret: opts.secret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: opts.secureCookies,
      maxAge: EIGHT_HOURS_MS,
    },
  });
}
