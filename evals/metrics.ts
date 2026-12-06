// Scoring functions for search results. All are "document-level": a result
// list of chunks is first turned into a list of documents (each doc counted
// once, at the rank of its best chunk), then compared with the expected docs.

import type { Hit } from "../src/retrieval/types.ts";

export const K_VALUES = [1, 3, 5, 10, 20, 50, 100] as const;

/** Chunk hits → unique doc ids, best first. */
export function rankedDocIds(hits: Hit[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of hits) {
    if (!seen.has(h.docId)) {
      seen.add(h.docId);
      out.push(h.docId);
    }
  }
  return out;
}

/** Recall@k: what fraction of the expected docs appear in the top k?
 *  Example: 2 expected docs, 1 of them in the top 10 → recall@10 = 0.5 */
export function recallAtK(ranked: string[], expected: string[], k: number): number {
  if (expected.length === 0) return 0;
  const top = new Set(ranked.slice(0, k));
  return expected.filter((id) => top.has(id)).length / expected.length;
}

/** Hit@k: 1 if at least one expected doc is in the top k, else 0. */
export function hitAtK(ranked: string[], expected: string[], k: number): number {
  const want = new Set(expected);
  return ranked.slice(0, k).some((id) => want.has(id)) ? 1 : 0;
}

/** Reciprocal rank: 1 / (position of the first expected doc), 0 if none found.
 *  Rank 1 → 1.0, rank 2 → 0.5, rank 10 → 0.1. MRR is its average over questions. */
export function reciprocalRank(ranked: string[], expected: string[]): number {
  const want = new Set(expected);
  const i = ranked.findIndex((id) => want.has(id));
  return i === -1 ? 0 : 1 / (i + 1);
}

/** 1-based rank of each expected doc (null = not retrieved). Useful for error analysis. */
export function goldRanks(ranked: string[], expected: string[]): Record<string, number | null> {
  return Object.fromEntries(expected.map((id) => {
    const i = ranked.indexOf(id);
    return [id, i === -1 ? null : i + 1];
  }));
}

/** p-th percentile (0..1) using the nearest-rank method. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
