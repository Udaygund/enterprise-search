// The eval harness: runs every question of a split through a retriever and
// scores the results. This is the "scorecard" every later choice is judged by.
//
// Run: pnpm eval evals/configs/bm25-subset50k.json            (dev split)
//      pnpm eval evals/configs/bm25-subset50k.json --limit 20 (quick check)
//      pnpm eval <config> --split test --final                (once, at the very end)
//
// Writes evals/results/<config name>__<split>.json, then refresh the summary
// table with: pnpm report
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadQuestions } from "../src/data.ts";
import { DATASETS_DIR, RESULTS_DIR, SPLITS_FILE } from "../src/paths.ts";
import { gitCommit, trackPeakRss } from "../src/provenance.ts";
import { qdrantMemoryMb } from "../src/qdrant/health.ts";
import type { Question } from "../src/types.ts";
import { createRetriever, loadExperiment } from "./experiment.ts";
import { goldRanks, hitAtK, K_VALUES, mean, percentile, rankedDocIds, recallAtK, reciprocalRank } from "./metrics.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    split: { type: "string", default: "dev" },
    final: { type: "boolean", default: false },
    limit: { type: "string" },
  },
});
const configFile = positionals[0];
if (!configFile) throw new Error("Usage: pnpm eval <config.json> [--split dev|test] [--limit N]");
const split = values.split;
if (split !== "dev" && split !== "test") throw new Error("--split must be dev or test");
if (split === "test" && !values.final) {
  throw new Error("The test split is held out for the final evaluation. Re-run with --final if this is that run.");
}

const exp = await loadExperiment(configFile);
const splits = JSON.parse(await readFile(SPLITS_FILE, "utf8")) as Record<"dev" | "test", string[]>;
const wanted = new Set(splits[split]);
let questions = (await loadQuestions()).filter((q) => wanted.has(q.question_id));
if (values.limit) questions = questions.slice(0, Number(values.limit));

// ---------- run ----------
type PerQuestion = {
  id: string;
  type: string;
  sources: string[];
  expected: number;
  rr: number;
  recall: Record<number, number>;
  hit: Record<number, number>;
  goldRanks: Record<string, number | null>;
  timings: Record<string, number>;
};

const retriever = createRetriever(exp);
const rss = trackPeakRss();
const perQuestion: PerQuestion[] = [];
const started = Date.now();
for (const q of questions) {
  const t0 = performance.now();
  const { hits, timings } = await retriever.search(q.question, exp.k);
  const total = performance.now() - t0;
  const ranked = rankedDocIds(hits);
  perQuestion.push({
    id: q.question_id,
    type: q.question_type,
    sources: q.source_types,
    expected: q.expected_doc_ids.length,
    rr: reciprocalRank(ranked, q.expected_doc_ids),
    recall: Object.fromEntries(K_VALUES.map((k) => [k, recallAtK(ranked, q.expected_doc_ids, k)])),
    hit: Object.fromEntries(K_VALUES.map((k) => [k, hitAtK(ranked, q.expected_doc_ids, k)])),
    goldRanks: goldRanks(ranked, q.expected_doc_ids),
    timings: { ...timings, total },
  });
  process.stdout.write(`\r${perQuestion.length}/${questions.length} questions`);
}
const nodeRssPeakMb = rss.stop();
const index = (await retriever.describe?.()) ?? {};
retriever.close?.();
console.log();

// ---------- aggregate ----------
function summarize(rows: PerQuestion[]) {
  return {
    n: rows.length,
    mrr: mean(rows.map((r) => r.rr)),
    recall: Object.fromEntries(K_VALUES.map((k) => [k, mean(rows.map((r) => r.recall[k]!))])),
    hit: Object.fromEntries(K_VALUES.map((k) => [k, mean(rows.map((r) => r.hit[k]!))])),
  };
}
function groupBy(rows: PerQuestion[], keys: (r: PerQuestion) => string[]) {
  const groups = new Map<string, PerQuestion[]>();
  for (const r of rows) for (const key of keys(r)) {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  return Object.fromEntries([...groups.entries()].sort().map(([k, rs]) => [k, summarize(rs)]));
}
const stages = [...new Set(perQuestion.flatMap((r) => Object.keys(r.timings)))];
const latencyMs = Object.fromEntries(stages.map((stage) => {
  const xs = perQuestion.map((r) => r.timings[stage] ?? 0);
  return [stage, { mean: mean(xs), p50: percentile(xs, 0.5), p95: percentile(xs, 0.95), p99: percentile(xs, 0.99) }];
}));

// Provenance: enough information to reproduce this exact run later.
const manifestFile = path.join(DATASETS_DIR, `${exp.corpus}.manifest.json`);
const corpusIdsSha256 = existsSync(manifestFile)
  ? (JSON.parse(await readFile(manifestFile, "utf8")) as { idsSha256: string }).idsSha256
  : null;

const result = {
  experiment: exp,
  split,
  limited: Boolean(values.limit),
  ranAt: new Date().toISOString(),
  gitCommit: gitCommit(),
  corpusIdsSha256,
  durationSec: (Date.now() - started) / 1000,
  costUsd: 0, // per-query cost: 0 here, since query vectors come from the cache (their one-off cost is in costs.jsonl)
  memory: {
    nodeRssPeakMb, // this eval process (includes the BM25 doc-id map, SQLite page cache, etc.)
    qdrantMb: exp.retriever.type === "dense" ? qdrantMemoryMb() : null, // Qdrant container, measured after the run
  },
  index,
  overall: summarize(perQuestion),
  byType: groupBy(perQuestion, (r) => [r.type]),
  bySource: groupBy(perQuestion, (r) => r.sources),
  latencyMs,
  perQuestion,
};

await mkdir(RESULTS_DIR, { recursive: true });
const suffix = values.limit ? `__limit${values.limit}` : "";
const outFile = path.join(RESULTS_DIR, `${exp.name}__${split}${suffix}.json`);
await writeFile(outFile, JSON.stringify(result, null, 2) + "\n");

// ---------- print ----------
const pctStr = (x: number) => (x * 100).toFixed(1);
console.log(`\n${exp.name} on ${split} (${perQuestion.length} questions)`);
console.log(`MRR ${result.overall.mrr.toFixed(3)} | ` +
  K_VALUES.map((k) => `R@${k} ${pctStr(result.overall.recall[k]!)}`).join(" | "));
console.table(Object.fromEntries(Object.entries(result.byType).map(([t, s]) => [t, {
  n: s.n, MRR: +s.mrr.toFixed(3), "R@1": +pctStr(s.recall[1]!), "R@10": +pctStr(s.recall[10]!), "R@100": +pctStr(s.recall[100]!),
}])));
for (const [stage, l] of Object.entries(latencyMs)) {
  console.log(`latency ${stage}: p50 ${l.p50.toFixed(1)}ms, p95 ${l.p95.toFixed(1)}ms, p99 ${l.p99.toFixed(1)}ms`);
}
console.log(`saved ${outFile}`);
