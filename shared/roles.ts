/**
 * DemoIQ roles, lowest to highest privilege.
 *  - rep:   runs demos and reads all published content
 *  - se:    everything a rep can do; later steps add SE-only content (technical deep dives)
 *  - admin: everything, plus the admin console (content, users, integrations, settings)
 */
export const ROLES = ["rep", "se", "admin"] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { rep: 0, se: 1, admin: 2 };

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** True when `actual` is at least as privileged as `required`. */
export function roleAtLeast(actual: Role, required: Role): boolean {
  return RANK[actual] >= RANK[required];
}
