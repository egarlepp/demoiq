import { useQuery } from "@tanstack/react-query";
import { api, type Catalog, type Demo, type DemoListItem, type KbEntry, type ProductPackage } from "./api";

// Content changes rarely during a session; keep it cached so screens switch instantly.
const CONTENT_STALE_MS = 5 * 60 * 1000;

export const useCatalog = () =>
  useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/content/catalog"), staleTime: CONTENT_STALE_MS });

export const useProductPackage = (slug: string | undefined) =>
  useQuery({
    queryKey: ["product", slug],
    queryFn: () => api<ProductPackage>(`/content/products/${slug}`),
    enabled: Boolean(slug),
    staleTime: CONTENT_STALE_MS,
  });

export const useKb = (productSlug: string | undefined) =>
  useQuery({
    queryKey: ["kb", productSlug],
    queryFn: () => api<KbEntry[]>(`/content/kb?product=${encodeURIComponent(productSlug ?? "")}`),
    enabled: Boolean(productSlug),
    staleTime: CONTENT_STALE_MS,
  });

export const useDemo = (id: string) =>
  useQuery({
    queryKey: ["demo", id],
    queryFn: () => api<Demo>(`/demos/${id}`),
    // While a finished demo is being logged to ImpactIQ, check back until it lands or fails.
    refetchInterval: (q) => (q.state.data?.impactiqStatus === "pending" ? 2_000 : false),
  });

export const useMyDemos = () => useQuery({ queryKey: ["demos"], queryFn: () => api<DemoListItem[]>("/demos?limit=20") });

export interface DemoTypes {
  /** "impactiq" when ImpactIQ is set up; null hides the question. */
  source: "impactiq" | null;
  types: string[];
  note: string | null;
}

export const useDemoTypes = () =>
  useQuery({ queryKey: ["demo-types"], queryFn: () => api<DemoTypes>("/demos/demo-types"), staleTime: CONTENT_STALE_MS, retry: false });
