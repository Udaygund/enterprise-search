// PAID: submits planned batch files to the OpenAI Batch API and collects results
// into the embedding cache. Every paid action needs explicit approval (--approve)
// and passes the budget check first.
//
// Lifecycle of one batch file:
//   pending → submitted (uploaded + batch created) → collected (vectors cached, cost recorded)
//                                                   → failed/expired (partial results kept;
//                                                     re-running embed:plan picks up what's missing)
import { createReadStream, existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import OpenAI from "openai";
import { requireSetting } from "../config.ts";
import { checkBudget, estimateEmbeddingUsd, recordCost, type EmbeddingModel } from "../costs.ts";
import { EmbeddingCache, FULL_DIMS } from "./cache.ts";
import { BATCHES_DIR, planDir, type PlanSummary } from "./plan.ts";

export type BatchState = {
  status: "pending" | "submitted" | "collected" | "failed";
  batchId?: string;
  inputFileId?: string;
  submittedAt?: string;
  collectedAt?: string;
  apiStatus?: string;
  plannedTokens: number;
  billedTokens?: number;
  vectorsStored?: number;
  failedRequests?: number;
};
export type PlanState = { planId: string; batches: Record<string, BatchState> };

const stateFile = (planId: string) => path.join(planDir(planId), "state.json");

export async function loadPlan(planId: string): Promise<PlanSummary> {
  const file = path.join(planDir(planId), "plan.json");
  if (!existsSync(file)) throw new Error(`No plan files for ${planId}. Run embed:plan with --write first.`);
  return JSON.parse(await readFile(file, "utf8")) as PlanSummary;
}

export async function loadState(plan: PlanSummary): Promise<PlanState> {
  if (existsSync(stateFile(plan.planId))) return JSON.parse(await readFile(stateFile(plan.planId), "utf8")) as PlanState;
  const batches: Record<string, BatchState> = {};
  plan.batches.forEach((b, i) => (batches[String(i).padStart(3, "0")] = { status: "pending", plannedTokens: b.tokens }));
  return { planId: plan.planId, batches };
}

async function saveState(state: PlanState): Promise<void> {
  await writeFile(stateFile(state.planId), JSON.stringify(state, null, 2) + "\n");
}

/** Tokens submitted but not yet collected, across ALL plans (they share one queue and one budget). */
export async function inFlightTokens(): Promise<number> {
  if (!existsSync(BATCHES_DIR)) return 0;
  let total = 0;
  for (const dir of await readdir(BATCHES_DIR)) {
    const file = path.join(BATCHES_DIR, dir, "state.json");
    if (!existsSync(file)) continue;
    const state = JSON.parse(await readFile(file, "utf8")) as PlanState;
    for (const b of Object.values(state.batches)) if (b.status === "submitted") total += b.plannedTokens;
  }
  return total;
}

export async function submitBatches(planId: string, opts: { approve: boolean; approveOverBudget: boolean; maxBatches?: number }): Promise<void> {
  const plan = await loadPlan(planId);
  const state = await loadState(plan);
  const pending = Object.entries(state.batches).filter(([, b]) => b.status === "pending");
  if (!pending.length) return console.log("Nothing pending in this plan.");

  // Fill the queue: in-flight tokens + new batches must stay ≤ the queue limit.
  let queued = await inFlightTokens();
  const toSubmit: [string, BatchState][] = [];
  for (const entry of pending) {
    if (opts.maxBatches !== undefined && toSubmit.length >= opts.maxBatches) break;
    if (queued + entry[1].plannedTokens > plan.queueTokenLimit) break;
    queued += entry[1].plannedTokens;
    toSubmit.push(entry);
  }
  if (!toSubmit.length) return console.log(`Queue is full (${queued.toLocaleString()} tokens in flight). Collect first.`);

  const tokens = toSubmit.reduce((a, [, b]) => a + b.plannedTokens, 0);
  const estimate = estimateEmbeddingUsd(tokens, plan.model as EmbeddingModel, true);
  const inFlightUsd = estimateEmbeddingUsd(await inFlightTokens(), plan.model as EmbeddingModel, true);
  console.log(`Would submit ${toSubmit.length} batch(es): ${tokens.toLocaleString()} tokens, ~$${estimate.toFixed(4)}` +
    (inFlightUsd ? ` (plus ~$${inFlightUsd.toFixed(4)} already in flight)` : ""));
  await checkBudget(estimate + inFlightUsd, opts.approveOverBudget);
  if (!opts.approve) {
    console.log("Not submitted: paid operation. Re-run with --approve once you've agreed to the cost.");
    return;
  }

  const openai = new OpenAI({ apiKey: requireSetting("OPENAI_API_KEY") });
  for (const [n, b] of toSubmit) {
    const info = plan.batches[Number(n)]!;
    const file = await openai.files.create({ file: createReadStream(info.file), purpose: "batch" });
    const batch = await openai.batches.create({
      input_file_id: file.id,
      endpoint: "/v1/embeddings",
      completion_window: "24h",
      metadata: { project: "enterprise-search", plan: planId, batch: n },
    });
    Object.assign(b, { status: "submitted", batchId: batch.id, inputFileId: file.id, submittedAt: new Date().toISOString(), apiStatus: batch.status });
    await saveState(state); // after every batch, so a crash never loses a batch id
    console.log(`submitted batch ${n}: ${batch.id} (${b.plannedTokens.toLocaleString()} tokens)`);
  }
}

type OutputLine = {
  custom_id: string;
  response?: { status_code: number; body: { data: { index: number; embedding: string }[]; usage: { prompt_tokens: number } } };
  error?: unknown;
};

function decodeVector(b64: string): Float32Array {
  const buf = Buffer.from(b64, "base64");
  // Copy to a fresh, aligned ArrayBuffer (little-endian float32, as sent by the API).
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

export async function collectBatches(planId: string): Promise<void> {
  const plan = await loadPlan(planId);
  const state = await loadState(plan);
  const openai = new OpenAI({ apiKey: requireSetting("OPENAI_API_KEY") });
  const cache = new EmbeddingCache(plan.model);
  try {
    for (const [n, b] of Object.entries(state.batches)) {
      if (b.status !== "submitted" || !b.batchId) continue;
      const batch = await openai.batches.retrieve(b.batchId);
      b.apiStatus = batch.status;
      const counts = batch.request_counts;
      console.log(`batch ${n} (${b.batchId}): ${batch.status}` + (counts ? `, ${counts.completed}/${counts.total} requests done, ${counts.failed} failed` : ""));
      const finished = ["completed", "failed", "expired", "cancelled"].includes(batch.status);
      if (!finished) continue;

      const keys = JSON.parse(await readFile(plan.batches[Number(n)]!.keysFile, "utf8")) as Record<string, string[]>;
      let billed = 0, stored = 0, failed = 0;
      if (batch.output_file_id) {
        // Stream the output line by line: one file can be hundreds of MB.
        const res = await openai.files.content(batch.output_file_id);
        const lines = createInterface({ input: Readable.fromWeb(res.body as never), crlfDelay: Infinity });
        let pendingWrites: { key: string; vec: Float32Array }[] = [];
        for await (const line of lines) {
          if (!line) continue;
          const out = JSON.parse(line) as OutputLine;
          const reqKeys = keys[out.custom_id];
          if (!out.response || out.response.status_code !== 200 || !reqKeys) {
            failed++;
            continue;
          }
          billed += out.response.body.usage.prompt_tokens;
          for (const d of out.response.body.data) {
            const vec = decodeVector(d.embedding);
            if (vec.length !== FULL_DIMS) throw new Error(`unexpected vector size ${vec.length}`);
            pendingWrites.push({ key: reqKeys[d.index]!, vec });
          }
          if (pendingWrites.length >= 5000) {
            cache.putMany(pendingWrites);
            stored += pendingWrites.length;
            pendingWrites = [];
          }
        }
        cache.putMany(pendingWrites);
        stored += pendingWrites.length;
      }
      // Failed requests are listed in a separate error file; the API's count covers them.
      failed = Math.max(failed, batch.request_counts?.failed ?? 0);

      const usd = estimateEmbeddingUsd(billed, plan.model as EmbeddingModel, true);
      if (billed > 0) {
        await recordCost({ job: `embed ${planId} batch ${n}`, model: plan.model, tokens: billed, usd, batch: true, note: b.batchId });
      }
      Object.assign(b, {
        status: batch.status === "completed" && failed === 0 ? "collected" : "failed",
        collectedAt: new Date().toISOString(), billedTokens: billed, vectorsStored: stored, failedRequests: failed,
      });
      await saveState(state);
      console.log(`  stored ${stored.toLocaleString()} vectors, billed ${billed.toLocaleString()} tokens ($${usd.toFixed(4)}), failed requests: ${failed}`);
      if (failed) console.log("  → re-run embed:plan --write for this corpus to create a retry batch for what's missing");
    }
  } finally {
    cache.close();
  }
  const summary = Object.values(state.batches).reduce<Record<string, number>>((acc, b) => ((acc[b.status] = (acc[b.status] ?? 0) + 1), acc), {});
  console.log(`plan ${planId}:`, summary);
}
