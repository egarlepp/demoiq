import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Fetching for admin-entered website sources. Every hop (including redirects) must be http(s)
 * to a public address, so a source can't be pointed at the database, the cloud metadata
 * service or anything else on DemoIQ's own network.
 */

export const USER_AGENT = "DemoIQ-DocSync/1.0";
const MAX_REDIRECTS = 5;

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateV4(ip);
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") || v6.startsWith("ff");
}

export class FetchRefused extends Error {}

/** `allowLocal` is for tests and development only: it lets http://localhost through. */
export async function assertPublicUrl(raw: string, allowLocal: boolean): Promise<URL> {
  const url = new URL(raw);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (allowLocal && local && (url.protocol === "http:" || url.protocol === "https:")) return url;
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new FetchRefused(`${url.protocol} links are not followed`);
  if (url.username || url.password) throw new FetchRefused("URLs with credentials are not allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new FetchRefused(`${url.hostname} is not a public address`);
  return url;
}

export interface FetchedText {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

/** GET with manual redirects (each hop checked), a timeout and a size cap. */
export async function safeGet(
  raw: string,
  opts: {
    allowLocal: boolean;
    maxBytes: number;
    timeoutMs?: number;
    accept?: string;
  },
): Promise<FetchedText> {
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current, opts.allowLocal);
    const res = await fetch(url, {
      redirect: "manual",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5",
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      current = new URL(res.headers.get("location")!, url).href;
      continue;
    }
    const contentType = res.headers.get("content-type") ?? "";
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > opts.maxBytes) {
      await res.body?.cancel();
      throw new FetchRefused(`larger than ${Math.round(opts.maxBytes / 1e6)} MB`);
    }
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > opts.maxBytes) {
        await reader.cancel();
        throw new FetchRefused(`larger than ${Math.round(opts.maxBytes / 1e6)} MB`);
      }
      chunks.push(value);
    }
    return {
      url: url.href,
      status: res.status,
      contentType,
      body: Buffer.concat(chunks).toString("utf8"),
    };
  }
  throw new FetchRefused("too many redirects");
}

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}
