// Phase 1: build a reproducible document subset.
//
// Contents: every "gold" document (a document some question needs) plus a
// stratified random sample of the rest. "Stratified" means each source keeps
// its share of the corpus, e.g. Slack is ~56% of the full corpus, so it is
// ~56% of the sampled documents too. A plain random sample could, by luck,
// under-sample small sources like Confluence.
//
// Run: pnpm subset [--size 50000] [--seed 42]
// Writes: data/processed/<name>.jsonl         (the documents; gitignored)
//         datasets/<name>.ids.txt             (sorted doc ids; committed)
//         datasets/<name>.manifest.json       (how it was made + stats; committed)
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { subsetFile } from "../src/corpus.ts";
import { loadQuestions, streamDocuments, streamFullDocuments } from "../src/data.ts";
import { DATASET_REPO, DATASET_REVISION, DATASETS_DIR, PROCESSED_DIR } from "../src/paths.ts";
import { seededRandom, shuffled } from "../src/random.ts";
import { countTokens } from "../src/tokens.ts";

const { values } = parseArgs({
  options: { size: { type: "string", default: "50000" }, seed: { type: "string", default: "42" } },
});
const size = Number(values.size);
const seed = Number(values.seed);
const name = `subset-${size >= 1000 ? `${size / 1000}k` : size}`;

// 1. Gold documents: every document listed by any question (dev and test alike,
//    so that test questions stay answerable on the subset).
const questions = await loadQuestions();
const gold = new Set(questions.flatMap((q) => q.expected_doc_ids));

// 2. First pass over the corpus: only ids and sources (fast, small).
//    A few doc_ids appear twice (see docs/DATA.md); we sample unique ids,
//    and an id is listed under the source where it first appears.
const idsBySource = new Map<string, string[]>();
const seenIds = new Set<string>();
let totalRows = 0;
for await (const batch of streamDocuments(["doc_id", "source_type"])) {
  for (const { doc_id, source_type } of batch) {
    totalRows++;
    const id = doc_id!;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    if (gold.has(id)) continue;
    if (!idsBySource.has(source_type!)) idsBySource.set(source_type!, []);
    idsBySource.get(source_type!)!.push(id);
  }
}
const totalDocs = seenIds.size;

// 3. Split the remaining slots across sources in proportion to their size.
//    "Largest remainder" rounding makes the counts add up to exactly `remaining`.
const remaining = size - gold.size;
const nonGoldTotal = totalDocs - gold.size;
const sources = [...idsBySource.keys()].sort();
const exact = sources.map((s) => (idsBySource.get(s)!.length / nonGoldTotal) * remaining);
const alloc = exact.map(Math.floor);
const byRemainder = sources.map((_, i) => i).sort((a, b) => (exact[b]! % 1) - (exact[a]! % 1));
const deficit = remaining - alloc.reduce((a, b) => a + b, 0);
for (let i = 0; i < deficit; i++) alloc[byRemainder[i]!]!++;

// 4. Sample within each source with a seeded shuffle (same seed → same subset).
const rand = seededRandom(seed);
const chosen = new Set(gold);
sources.forEach((source, i) => {
  for (const id of shuffled(idsBySource.get(source)!, rand).slice(0, alloc[i])) chosen.add(id);
});
if (chosen.size !== size) throw new Error(`expected ${size} docs, got ${chosen.size}`);

// 5. Second pass: write the chosen documents and count their tokens exactly.
await mkdir(PROCESSED_DIR, { recursive: true });
const out = createWriteStream(subsetFile(name));
const stats = new Map<string, { docs: number; gold: number; tokens: number; maxTokens: number }>();
let written = 0; // rows; can be a little above `size` because of the shared ids
for await (const batch of streamFullDocuments()) {
  for (const doc of batch) {
    if (!chosen.has(doc.doc_id)) continue;
    // Count title + content: that's what will be embedded.
    const tokens = countTokens(`${doc.title}\n${doc.content}`);
    const s = stats.get(doc.source_type) ?? { docs: 0, gold: 0, tokens: 0, maxTokens: 0 };
    s.docs++;
    s.tokens += tokens;
    s.maxTokens = Math.max(s.maxTokens, tokens);
    if (gold.has(doc.doc_id)) s.gold++;
    stats.set(doc.source_type, s);
    if (!out.write(JSON.stringify(doc) + "\n")) await new Promise((r) => out.once("drain", r));
    written++;
  }
  process.stdout.write(`\rwritten ${written.toLocaleString()} rows`);
}
await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
console.log();

// 6. Committed files: the id list and a manifest describing exactly how it was built.
const ids = [...chosen].sort();
const idsText = ids.join("\n") + "\n";
await mkdir(DATASETS_DIR, { recursive: true });
await writeFile(path.join(DATASETS_DIR, `${name}.ids.txt`), idsText);
const perSource = Object.fromEntries([...stats.entries()].sort((a, b) => b[1].docs - a[1].docs));
const totalTokens = [...stats.values()].reduce((a, s) => a + s.tokens, 0);
const manifest = {
  name,
  dataset: { repo: DATASET_REPO, revision: DATASET_REVISION, totalRows, uniqueDocIds: totalDocs },
  method: "all gold docs + stratified (proportional-by-source) seeded random sample of non-gold docs",
  seed,
  size,
  rows: written,
  goldDocs: gold.size,
  sampledDocs: size - gold.size,
  idsSha256: createHash("sha256").update(idsText).digest("hex"),
  tokenizer: "cl100k_base (title + newline + content)",
  totalTokens,
  perSource,
  createdAt: new Date().toISOString(),
};
await writeFile(path.join(DATASETS_DIR, `${name}.manifest.json`), JSON.stringify(manifest, null, 2) + "\n");
console.table(perSource);
console.log(`${name}: ${size} docs (${gold.size} gold), ${totalTokens.toLocaleString()} tokens`);
