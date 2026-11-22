export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface Envelope<T> {
  data: T;
  error: { code: string; message: string } | null;
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? "GET",
    credentials: "same-origin",
    headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  let payload: Envelope<T> | undefined;
  try {
    payload = (await res.json()) as Envelope<T>;
  } catch {
    throw new ApiError(res.status, "bad_response", `Unexpected response from server (${res.status})`);
  }
  if (!res.ok || payload.error) {
    throw new ApiError(res.status, payload.error?.code ?? "error", payload.error?.message ?? `Request failed (${res.status})`);
  }
  return payload.data;
}

export interface Me {
  id: string;
  email: string;
  displayName: string;
  role: "rep" | "se" | "admin";
}

export interface CatalogProduct {
  slug: string;
  name: string;
  tagline: string;
  family: string;
  moduleLabel: string | null;
  status: string;
}

export interface Catalog {
  products: CatalogProduct[];
  personas: { slug: string; label: string }[];
  pains: { slug: string; label: string }[];
}

export interface ProductPackage {
  product: CatalogProduct & { closingQuestion: string };
  steps: { id: string; title: string; durationMinutes: number; optional: boolean }[];
  discovery: { id: string; question: string }[];
  objections: { id: string; question: string }[];
  competitors: { id: string; competitorLabel: string }[];
}
