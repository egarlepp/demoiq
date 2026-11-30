import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { MeetingLength } from "@shared/demo-plan";
import { api, type Catalog, type Demo, type DemoPackage, type DemoListItem, type KbEntry, type ProductPackage } from "./api";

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

/** The merged, time-fitted plan for these products (in order). Setup previews it; the demo screens run from it. */
export const usePlan = (productSlugs: readonly string[], meetingMinutes: MeetingLength | null, { preview = false } = {}) =>
  useQuery({
    queryKey: ["plan", productSlugs.join(","), meetingMinutes],
    queryFn: () =>
      api<DemoPackage>(
        `/content/plan?products=${productSlugs.map(encodeURIComponent).join(",")}${meetingMinutes ? `&minutes=${meetingMinutes}` : ""}`,
      ),
    enabled: productSlugs.length > 0,
    staleTime: CONTENT_STALE_MS,
    // While setup changes the choice, keep showing the last plan instead of flashing a spinner.
    ...(preview && { placeholderData: keepPreviousData }),
  });

/** The plan a demo session runs from. Older demos have no productSlugs; they run their one product. */
export const useDemoPackage = (demo: Pick<Demo, "productSlug" | "productSlugs" | "meetingMinutes"> | undefined) =>
  usePlan(demo ? (demo.productSlugs.length ? demo.productSlugs : [demo.productSlug]) : [], demo?.meetingMinutes ?? null);

export const useKb = (productSlugs: readonly string[]) =>
  useQuery({
    queryKey: ["kb", productSlugs.join(",")],
    queryFn: () => api<KbEntry[]>(`/content/kb?product=${productSlugs.map(encodeURIComponent).join(",")}`),
    enabled: productSlugs.length > 0,
    staleTime: CONTENT_STALE_MS,
  });

export const useDemo = (id: string) =>
  useQuery({
    queryKey: ["demo", id],
    queryFn: () => api<Demo>(`/demos/${id}`),
  });

export const useMyDemos = () => useQuery({ queryKey: ["demos"], queryFn: () => api<DemoListItem[]>("/demos?limit=20") });
