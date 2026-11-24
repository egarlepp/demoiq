import { z } from "zod";

/**
 * Icons and images for products and demo steps. An icon is a Lucide icon name (kebab-case, e.g.
 * "shield-check") with an optional colour; a product can also have its own image (logo), stored as
 * a data URI so it travels with the content and needs no file storage.
 */

export const ICON_COLORS = [
  "#2563eb",
  "#0891b2",
  "#059669",
  "#65a30d",
  "#d97706",
  "#ea580c",
  "#dc2626",
  "#db2777",
  "#7c3aed",
  "#475569",
] as const;

/** Largest image accepted, before base64 encoding. */
export const MAX_IMAGE_BYTES = 150 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;

export const iconName = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be an icon name like shield-check")
  .max(64);

export const iconColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "must be a colour like #2563eb")
  .transform((c) => c.toLowerCase());

const DATA_URI = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/;

export const imageDataUri = z
  .string()
  .max(Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64, `must be ${MAX_IMAGE_BYTES / 1024} KB or smaller`)
  .regex(DATA_URI, "must be a PNG, JPEG, WebP or SVG image");

/** Empty strings from the admin form mean "none". */
export const optional = <T extends z.ZodType<string>>(schema: T) =>
  z
    .union([z.literal(""), schema])
    .nullable()
    .default(null)
    .transform((v) => (v ? (v as string) : null));

export interface Iconish {
  icon: string | null;
  iconColor: string | null;
  image?: string | null;
}
