// FREE (after embeddings are cached): loads chunk vectors from the embedding
// cache into a Qdrant collection, and records build time, memory and disk use.
//
// Run: pnpm index:dense --corpus subset-5k --chunks c512 --dims 1536 --storage ram
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { streamChunks } from "../src/chunking/stream.ts";
import type { CorpusName } from "../src/corpus.ts";
import { EMBEDDING_MODEL, EmbeddingCache, shorten } from "../src/embeddings/cache.ts";
import { gitCommit } from "../src/provenance.ts";
import { collectionDiskMb, collectionName, qdrant, recreateCollection, upsertAll, waitUntilIndexed, type Point, type StorageMode } from "../src/qdrant/collections.ts";
import { qdrantMemoryMb, requireHealthy } from "../src/qdrant/health.ts";

const { values } = parseArgs({
  options: {
    corpus: { type: "string", default: "subset-5k" },
    chunks: { type: "string", default: "c512" },
    dims: { type: "string", default: "1536" },
    storage: { type: "string", default: "ram" },
    m: { type: "string", default: "16" },
    "ef-construct": { type: "string", default: "100" },
  },
});
const corpus = values.corpus as CorpusName;
const dims = Number(values.dims);
const storage = values.storage as StorageMode;
const name = collectionName(corpus, values.chunks, dims, storage);

await requireHealthy(); // Docker + Qdrant up, right version

// 1. Every chunk must already have an embedding; check before touching Qdrant.
const cache = new EmbeddingCache(EMBEDDING_MODEL, true);
let total = 0, missing = 0;
for await (const batch of streamChunks(corpus, values.chunks)) {
  for (const c of batch) {
    total++;
    if (!cache.has(c.text)) missing++;
  }
}
if (missing) {
  throw new Error(`${missing.toLocaleString()} of ${total.toLocaleString()} chunks have no embedding yet. ` +
    `Run embed:plan --write / embed:submit / embed:collect for ${corpus} ${values.chunks} first.`);
}

// 2. Build the collection.
const client = qdrant();
const spec = { name, dims, storage, hnswM: Number(values.m), hnswEfConstruct: Number(values["ef-construct"]) };
const memBefore = qdrantMemoryMb();
await recreateCollection(client, spec);
let id = 0;
async function* points(): AsyncGenerator<Point[]> {
  for await (const batch of streamChunks(corpus, values.chunks)) {
    yield batch.map((c) => ({
      id: ++id,
      vector: Array.from(shorten(cache.get(c.text)!, dims)),
      payload: { doc_id: c.docId, chunk_id: c.chunkId },
    }));
  }
}
const t0 = Date.now();
const n = await upsertAll(client, name, points());
const uploadSec = (Date.now() - t0) / 1000;
const indexSec = (await waitUntilIndexed(client, name)) / 1000;
cache.close();

// 3. Record what it took.
const stats = {
  collection: name, corpus, chunks: values.chunks, dims, storage,
  hnsw: { m: spec.hnswM, efConstruct: spec.hnswEfConstruct },
  points: n,
  gitCommit: gitCommit(),
  builtAt: new Date().toISOString(),
  uploadSec, indexSec,
  qdrantMemoryMb: { before: memBefore, after: qdrantMemoryMb() },
  diskMb: collectionDiskMb(name),
};
console.log(JSON.stringify(stats, null, 2));
await mkdir(path.join("evals", "index-stats"), { recursive: true });
await writeFile(path.join("evals", "index-stats", `${name}.json`), JSON.stringify(stats, null, 2) + "\n");
