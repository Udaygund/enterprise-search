// The contract every search method follows, so the eval harness can score
// BM25, dense, hybrid and reranked search the same way.

export type Hit = {
  docId: string;
  score: number;
  chunkId?: string; // set by chunk-based retrievers (Phase 3+)
};

export type SearchResult = {
  hits: Hit[]; // best first; may contain several chunks of the same document
  timings: Record<string, number>; // milliseconds per stage, e.g. { bm25: 12.3 }
};

export interface Retriever {
  search(query: string, k: number): Promise<SearchResult>;
  /** Facts about the index (size on disk, number of points...) for the results file. */
  describe?(): Promise<Record<string, unknown>>;
  close?(): void;
}
