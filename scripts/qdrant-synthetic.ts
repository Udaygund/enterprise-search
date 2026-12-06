// FREE: a scale test with random vectors, to learn what Qdrant needs on this Mac
// BEFORE paying for real embeddings. Measures RAM, disk, build time and query
// latency for a given number of points, dimensions and storage mode.
//
// Random vectors are a worst case for the search graph (real embeddings cluster),
// so build times here are pessimistic. Recall is not measured: random data has no
// right answers.
//
// Run: pnpm qdrant:synthetic --points 160000 --dims 1536 --storage disk-int8
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { requireHealthy, qdrantMemoryMb } from "../src/qdrant/health.ts";
import { collectionDiskMb, qdrant, recreateCollection, upsertAll, waitUntilIndexed, type Point, type StorageMode } from "../src/qdrant/collections.ts";
import { seededRandom } from "../src/random.ts";
import { percentile } from "../evals/metrics.ts";

const { values } = parseArgs({
  options: {
    points: { type: "string", default: "160000" },
    dims: { type: "string", default: "1536" },
    storage: { type: "string", default: "disk-int8" },
    keep: { type: "boolean", default: false },
  },
});
const points = Number(values.points);
const dims = Number(values.dims);
const storage = values.storage as StorageMode;
const name = `synthetic__p${points}__d${dims}__${storage}`;

await requireHealthy();
const client = qdrant();
const rand = seededRandom(7);
const unitVector = () => {
  // Gaussian-ish via sum of uniforms, then normalized: direction is uniform enough here.
  const v = Array.from({ length: dims }, () => rand() + rand() + rand() - 1.5);
  const norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return v.map((x) => x / norm);
};

const memBefore = qdrantMemoryMb();
await recreateCollection(client, { name, dims, storage, hnswM: 16, hnswEfConstruct: 100 });
const t0 = Date.now();
async function* groups(): AsyncGenerator<Point[]> {
  for (let start = 0; start < points; start += 2048) {
    const n = Math.min(2048, points - start);
    yield Array.from({ length: n }, (_, i) => ({ id: start + i + 1, vector: unitVector(), payload: { doc_id: `doc_${(start + i) % 50000}` } }));
  }
}
await upsertAll(client, name, groups());
const uploadSec = (Date.now() - t0) / 1000;
const indexSec = (await waitUntilIndexed(client, name)) / 1000;
const memAfterIndex = qdrantMemoryMb();

const latencies: number[] = [];
for (let i = 0; i < 100; i++) {
  const q = unitVector();
  const s = performance.now();
  await client.query(name, {
    query: q, limit: 300, with_payload: ["doc_id"],
    params: { hnsw_ef: 128, ...(storage === "disk-int8" ? { quantization: { rescore: true, oversampling: 2 } } : {}) },
  });
  latencies.push(performance.now() - s);
}
const memAfterQueries = qdrantMemoryMb();
const disk = collectionDiskMb(name);

const result = {
  name, points, dims, storage, hnsw: { m: 16, efConstruct: 100 }, queryParams: { limit: 300, hnswEf: 128 },
  ranAt: new Date().toISOString(),
  uploadSec, indexSec,
  qdrantMemoryMb: { before: memBefore, afterIndex: memAfterIndex, afterQueries: memAfterQueries },
  diskMb: disk,
  rawFloat32Mb: +((points * dims * 4) / 1024 ** 2).toFixed(0),
  queryLatencyMs: { p50: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), p99: percentile(latencies, 0.99) },
};
console.log(JSON.stringify(result, null, 2));
await mkdir(path.join("evals", "qdrant-synthetic"), { recursive: true });
await writeFile(path.join("evals", "qdrant-synthetic", `${name}.json`), JSON.stringify(result, null, 2) + "\n");
if (!values.keep) await client.deleteCollection(name);
