import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodType } from "zod";

/** Every JSON response uses one envelope: { data, error }. */
export function ok<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ data, error: null });
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
    readonly details?: unknown,
  ) {
    super(message ?? code);
  }
}

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new HttpError(
      400,
      "validation_failed",
      "Request body is invalid",
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ data: null, error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ data: null, error: { code: "validation_failed", message: "Invalid input", details: err.issues } });
    return;
  }
  if (err && typeof err === "object" && "type" in err && err.type === "entity.parse.failed") {
    res.status(400).json({ data: null, error: { code: "invalid_json", message: "Malformed JSON body" } });
    return;
  }
  const pgCode = postgresErrorCode(err);
  if (pgCode === "23505") {
    res.status(409).json({ data: null, error: { code: "duplicate", message: "An item with the same unique value already exists" } });
    return;
  }
  if (pgCode === "23503") {
    res.status(409).json({ data: null, error: { code: "in_use", message: "This item is referenced by other records" } });
    return;
  }
  console.error("[http] unhandled error:", err);
  res.status(500).json({ data: null, error: { code: "internal_error", message: "Something went wrong" } });
}

/** Postgres SQLSTATE from a pg error, including one wrapped by Drizzle as `cause`. */
function postgresErrorCode(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}
