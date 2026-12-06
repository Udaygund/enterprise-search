// Embedding plans: which chunk texts still need embeddings, exactly how many
// tokens that is, what it will cost, and the batch files to send.
//
// Planning is FREE (no API calls). Submitting is a separate, approved step.
import { createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CorpusName } from "../corpus.ts";
import { estimateEmbeddingUsd, type EmbeddingModel } from "../costs.ts";
import { config } from "../config.ts";
import { streamChunks } from "../chunking/stream.ts";
import { EmbeddingCache, cacheKey } from "./cache.ts";
import { BatchPacker, defaultPackLimits, type PackedBatch } from "./pack.ts";

export const BATCHES_DIR = path.join(config.DATA_DIR, "batches");
export const PLAN_RECORDS_DIR = path.join("evals", "embedding-plans"); // committed summaries

export type BatchFileInfo = { file: string; keysFile: string; requests: number; inputs: number; tokens: number; bytes: number };

export type PlanSummary = {
  planId: string;
  corpus: string;
  chunks: string;
  model: EmbeddingModel;
  createdAt: string;
  totalChunks: number;
  totalChunkTokens: number; // all chunks, cached or not (overlap and headers included)
  uniqueTexts: number;
  alreadyCached: number;
  toEmbed: { texts: number; tokens: number };
  estimateUsd: { standard: number; batch: number };
  queueTokenLimit: number;
  batches: BatchFileInfo[];
};

export function planDir(planId: string): string {
  return path.join(BATCHES_DIR, planId);
}

export async function makePlan(opts: {
  corpus: CorpusName;
  chunks: string;
  model: EmbeddingModel;
  queueTokenLimit: number;
  write: boolean; // false = just count and estimate
}): Promise<PlanSummary> {
  const planId = `${opts.corpus}__${opts.chunks}__${opts.model}`;
  const dir = planDir(planId);
  if (opts.write) {
    await rm(dir, { recursive: true, force: true }); // a plan is rebuilt from the cache state each time
    await mkdir(dir, { recursive: true });
  }

  const cache = new EmbeddingCache(opts.model);
  const seen = new Set<string>();
  let totalChunks = 0, totalChunkTokens = 0, alreadyCached = 0, embedTexts = 0, embedTokens = 0;
  const batches: BatchFileInfo[] = [];
  const pending: Promise<void>[] = [];

  const packer = new BatchPacker(defaultPackLimits(opts.queueTokenLimit), (batch: PackedBatch) => {
    const n = String(batches.length).padStart(3, "0");
    const info: BatchFileInfo = {
      file: path.join(dir, `batch-${n}.jsonl`),
      keysFile: path.join(dir, `batch-${n}.keys.json`),
      requests: batch.requests.length, inputs: batch.inputs, tokens: batch.tokens, bytes: batch.bytes,
    };
    batches.push(info);
    if (opts.write) pending.push(writeBatchFile(info, n, batch, opts.model));
  });

  for await (const chunkBatch of streamChunks(opts.corpus, opts.chunks)) {
    for (const chunk of chunkBatch) {
      totalChunks++;
      totalChunkTokens += chunk.tokens;
      const key = cacheKey(opts.model, chunk.text);
      if (seen.has(key)) continue; // the same text twice (e.g. near-duplicate docs) is embedded once
      seen.add(key);
      if (cache.has(chunk.text)) {
        alreadyCached++;
        continue;
      }
      embedTexts++;
      embedTokens += chunk.tokens;
      packer.add({ key, text: chunk.text, tokens: chunk.tokens });
    }
  }
  packer.finish();
  await Promise.all(pending);
  cache.close();

  const summary: PlanSummary = {
    planId,
    corpus: opts.corpus,
    chunks: opts.chunks,
    model: opts.model,
    createdAt: new Date().toISOString(),
    totalChunks,
    totalChunkTokens,
    uniqueTexts: seen.size,
    alreadyCached,
    toEmbed: { texts: embedTexts, tokens: embedTokens },
    estimateUsd: {
      standard: estimateEmbeddingUsd(embedTokens, opts.model, false),
      batch: estimateEmbeddingUsd(embedTokens, opts.model, true),
    },
    queueTokenLimit: opts.queueTokenLimit,
    batches,
  };
  if (opts.write) {
    await writeFile(path.join(dir, "plan.json"), JSON.stringify(summary, null, 2) + "\n");
    await mkdir(PLAN_RECORDS_DIR, { recursive: true });
    await writeFile(path.join(PLAN_RECORDS_DIR, `${planId}.json`), JSON.stringify(summary, null, 2) + "\n");
  }
  return summary;
}

/** One JSONL line per request, in the Batch API format. The keys file maps each
 *  request's inputs (by position) back to cache keys. */
async function writeBatchFile(info: BatchFileInfo, n: string, batch: PackedBatch, model: string): Promise<void> {
  const out = createWriteStream(info.file);
  const keys: Record<string, string[]> = {};
  for (const [r, req] of batch.requests.entries()) {
    const customId = `b${n}-r${String(r).padStart(5, "0")}`;
    keys[customId] = req.items.map((i) => i.key);
    const line = {
      custom_id: customId,
      method: "POST",
      url: "/v1/embeddings",
      // base64 output is ~4x smaller than a JSON list of floats; no `dimensions`:
      // we store full 1536-d vectors and shorten them locally for free.
      body: { model, input: req.items.map((i) => i.text), encoding_format: "base64" },
    };
    if (!out.write(JSON.stringify(line) + "\n")) await new Promise((r) => out.once("drain", r));
  }
  await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  await writeFile(info.keysFile, JSON.stringify(keys));
}
