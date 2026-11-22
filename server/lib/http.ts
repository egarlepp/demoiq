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
  console.error("[http] unhandled error:", err);
  res.status(500).json({ data: null, error: { code: "internal_error", message: "Something went wrong" } });
}
