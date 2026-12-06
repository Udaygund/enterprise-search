// Creating and filling Qdrant collections for dense (embedding) search.
//
// Storage modes (the memory experiment):
//   "ram"        full float32 vectors in RAM. Fastest, most memory.
//   "disk-int8"  full vectors on disk (memory-mapped); an int8 copy (4x smaller)
//                stays in RAM for the first pass, then the top candidates are
//                rescored with the exact on-disk vectors.
import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.ts";
import { QDRANT_CONTAINER } from "./health.ts";
import { execFileSync } from "node:child_process";

export type StorageMode = "ram" | "disk-int8";
export const STORAGE_MODES: StorageMode[] = ["ram", "disk-int8"];

export type CollectionSpec = {
  name: string;
  dims: number;
  storage: StorageMode;
  hnswM: number; // links per node in the search graph (more = better recall, more memory)
  hnswEfConstruct: number; // search width while building (more = better graph, slower build)
};

export type Point = { id: number; vector: number[]; payload: Record<string, unknown> };

export function qdrant(): QdrantClient {
  return new QdrantClient({ url: config.QDRANT_URL, checkCompatibility: false });
}

export function collectionName(corpus: string, chunks: string, dims: number, storage: StorageMode): string {
  return `${corpus}__${chunks}__d${dims}__${storage}`;
}

export async function recreateCollection(client: QdrantClient, spec: CollectionSpec): Promise<void> {
  if ((await client.collectionExists(spec.name)).exists) await client.deleteCollection(spec.name);
  await client.createCollection(spec.name, {
    vectors: { size: spec.dims, distance: "Cosine", on_disk: spec.storage !== "ram" },
    hnsw_config: { m: spec.hnswM, ef_construct: spec.hnswEfConstruct, on_disk: false },
    on_disk_payload: true, // payloads (doc ids) are only read for the final results
    ...(spec.storage === "disk-int8"
      ? { quantization_config: { scalar: { type: "int8", quantile: 0.99, always_ram: true } } }
      : {}),
  });
  // Lets us filter by document later (e.g. source type) without a full scan.
  await client.createPayloadIndex(spec.name, { field_name: "doc_id", field_schema: "keyword" });
}

/** Uploads points in groups; `wait: false` lets Qdrant index while we keep sending. */
export async function upsertAll(client: QdrantClient, name: string, groups: AsyncIterable<Point[]>): Promise<number> {
  let n = 0;
  for await (const points of groups) {
    for (let i = 0; i < points.length; i += 256) {
      await client.upsert(name, { wait: false, points: points.slice(i, i + 256) });
    }
    n += points.length;
    process.stdout.write(`\rupserted ${n.toLocaleString()} points`);
  }
  process.stdout.write("\n");
  return n;
}

/** Waits until Qdrant has finished building the search index ("green"). */
export async function waitUntilIndexed(client: QdrantClient, name: string, timeoutMs = 3 * 3600_000): Promise<number> {
  const start = Date.now();
  for (;;) {
    const info = await client.getCollection(name);
    const indexed = info.indexed_vectors_count ?? 0;
    const total = info.points_count ?? 0;
    process.stdout.write(`\rindexing: ${info.status}, ${indexed.toLocaleString()}/${total.toLocaleString()} vectors in the graph`);
    if (info.status === "green" && (info.optimizer_status === "ok" || (info.optimizer_status as unknown) === "ok")) break;
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for indexing");
    await new Promise((r) => setTimeout(r, 2000));
  }
  process.stdout.write("\n");
  return Date.now() - start;
}

/** Disk used by one collection inside the container, in MB (null if unavailable). */
export function collectionDiskMb(name: string): number | null {
  try {
    const out = execFileSync("docker", ["exec", QDRANT_CONTAINER, "du", "-sm", `/qdrant/storage/collections/${name}`], { stdio: ["ignore", "pipe", "ignore"] }).toString();
    return Number(out.split(/\s+/)[0]);
  } catch {
    return null;
  }
}
