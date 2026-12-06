// Dense (embedding) search: find the chunks whose vectors point the same way
// as the question's vector (cosine similarity), using a Qdrant collection.
//
// The question's vector comes from the embedding cache (filled by
// `pnpm embed:queries`), so evals never call a paid API. A live system would
// call OpenAI per question (~100–300 ms); that cost is measured in Phase 7.
import { sanitizeForEmbedding } from "../chunking/chunker.ts";
import type { CorpusName } from "../corpus.ts";
import { EMBEDDING_MODEL, EmbeddingCache, shorten } from "../embeddings/cache.ts";
import { collectionDiskMb, collectionName, qdrant, type StorageMode } from "../qdrant/collections.ts";
import type { Retriever, SearchResult } from "./types.ts";

export type DenseOptions = {
  chunks: string; // chunk config, e.g. "c512"
  dims: number; // 1536, 512, 256: shortened from the cached 1536-d vectors
  storage: StorageMode;
  hnswEf: number; // search width: bigger = more accurate, slower
  chunkLimit: number; // chunks fetched per query (several chunks can share a document)
  oversampling: number; // disk-int8 only: candidates rescored per result
};

export function openDense(corpus: CorpusName, opts: DenseOptions): Retriever {
  const client = qdrant();
  const collection = collectionName(corpus, opts.chunks, opts.dims, opts.storage);
  const cache = new EmbeddingCache(EMBEDDING_MODEL, true);

  return {
    async search(question: string, k: number): Promise<SearchResult> {
      const t0 = performance.now();
      const full = cache.get(sanitizeForEmbedding(question));
      if (!full) throw new Error("Question embedding not cached. Run: pnpm embed:queries --approve");
      const vector = Array.from(shorten(full, opts.dims));
      const t1 = performance.now();
      const res = await client.query(collection, {
        query: vector,
        limit: Math.max(k, opts.chunkLimit),
        with_payload: ["doc_id", "chunk_id"],
        params: {
          hnsw_ef: opts.hnswEf,
          ...(opts.storage === "disk-int8" ? { quantization: { rescore: true, oversampling: opts.oversampling } } : {}),
        },
      });
      const t2 = performance.now();
      const hits = res.points.map((p) => ({
        docId: String(p.payload?.doc_id),
        chunkId: String(p.payload?.chunk_id),
        score: p.score,
      }));
      return { hits, timings: { queryVector: t1 - t0, qdrant: t2 - t1 } };
    },
    describe: async () => {
      const info = await client.getCollection(collection);
      return { collection, points: info.points_count, segments: info.segments_count, diskMb: collectionDiskMb(collection) };
    },
    close: () => cache.close(),
  };
}
