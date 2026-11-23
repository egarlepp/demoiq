import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ContentType } from "@shared/schema";
import type { InsightsReport } from "@shared/insights";
import { api } from "../lib/api";

export type { InsightsReport };
export type ContentStatus = "draft" | "published" | "retired";

/** A content row as the admin API returns it: the item's own fields plus publishing metadata. */
export type ContentItem = Record<string, unknown> & {
  status: ContentStatus;
  reviewedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

export interface ContentVersion {
  id: number;
  version: number;
  action: string;
  snapshot: Record<string, unknown>;
  actorEmail: string | null;
  at: string;
}

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: "rep" | "se" | "admin";
  disabledAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  ssoProvider: "okta" | "azure" | null;
  hasPassword: boolean;
}

export interface SettingView {
  key: string;
  label: string;
  secret: boolean;
  value: unknown;
  configured: boolean;
  updatedAt: string | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
}

const contentPath = (type: ContentType, product?: string) =>
  `/admin/content/${type}${product ? `?product=${encodeURIComponent(product)}` : ""}`;

export const useContentList = (type: ContentType, product?: string, enabled = true) =>
  useQuery({
    queryKey: ["admin", "content", type, product ?? null],
    queryFn: () => api<ContentItem[]>(contentPath(type, product)),
    enabled,
  });

export const useContentVersions = (type: ContentType, key: string | null) =>
  useQuery({
    queryKey: ["admin", "versions", type, key],
    queryFn: () => api<ContentVersion[]>(`/admin/content/${type}/${encodeURIComponent(key!)}/versions`),
    enabled: Boolean(key),
  });

/** After any content change: refresh admin lists and the cached content the demo screens use. */
export function useInvalidateContent() {
  const qc = useQueryClient();
  return (type: ContentType) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin", "content", type] }),
      qc.invalidateQueries({ queryKey: ["admin", "versions", type] }),
      qc.invalidateQueries({ queryKey: ["catalog"] }),
      qc.invalidateQueries({ queryKey: ["product"] }),
      qc.invalidateQueries({ queryKey: ["kb"] }),
    ]);
}

export function useContentMutation<TVars>(type: ContentType, fn: (vars: TVars) => Promise<ContentItem | unknown>) {
  const invalidate = useInvalidateContent();
  return useMutation({ mutationFn: fn, onSuccess: () => invalidate(type) });
}

export const useInsights = (days: number, product: string) =>
  useQuery({
    queryKey: ["admin", "insights", days, product],
    queryFn: () => api<InsightsReport>(`/admin/insights?days=${days}${product ? `&product=${encodeURIComponent(product)}` : ""}`),
  });

export const useAdminUsers = () => useQuery({ queryKey: ["admin", "users"], queryFn: () => api<AdminUser[]>("/admin/users") });
export const useSettings = () => useQuery({ queryKey: ["admin", "settings"], queryFn: () => api<SettingView[]>("/admin/settings") });
export const useAudit = (limit: number) =>
  useQuery({ queryKey: ["admin", "audit", limit], queryFn: () => api<AuditEntry[]>(`/admin/audit?limit=${limit}`) });
