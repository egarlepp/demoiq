/**
 * Rescue Me keyword matching, ported from the original tool and extended to return
 * ranked matches. Scores are hits per keyword: a full keyword phrase found in the
 * question counts 1, and each partial word overlap counts 0.3.
 */
export interface KbCandidate {
  id: string;
  productSlugs: string[];
  keywords: string[];
  question: string;
  answer: string;
}

export interface KbMatch<T extends KbCandidate> {
  entry: T;
  score: number;
}

const STOP_WORDS = new Set(["a", "an", "the", "is", "it", "to", "of", "and", "or", "do", "does", "can", "we", "you", "i", "in", "on", "for", "with", "how", "what"]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export function kbScore(entry: Pick<KbCandidate, "keywords" | "question">, query: string): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const qWords = words(q);
  // Entries without keywords fall back to the words of their own question.
  const keywords = entry.keywords.length ? entry.keywords : words(entry.question);
  if (!keywords.length || !qWords.length) return 0;
  let hits = 0;
  for (const kw of keywords) {
    const k = kw.toLowerCase();
    if (q.includes(k)) hits += 1;
    for (const part of words(k)) {
      if (qWords.some((w) => w === part || (w.length > 3 && part.length > 3 && (w.includes(part) || part.includes(w))))) hits += 0.3;
    }
  }
  return hits / keywords.length;
}

/** Entries that apply to the product (or to every product), best first, above the original tool's threshold. */
export function searchKb<T extends KbCandidate>(entries: T[], productSlug: string, query: string, limit = 3): KbMatch<T>[] {
  return entries
    .filter((e) => e.productSlugs.length === 0 || e.productSlugs.includes(productSlug))
    .map((entry) => ({ entry, score: kbScore(entry, query) }))
    .filter((m) => m.score >= 1 / Math.max(m.entry.keywords.length, 1) - 1e-9 && m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
