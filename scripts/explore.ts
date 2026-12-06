// Phase 0: look at the data before building anything.
// Answers: how many documents per source, how long they are (in tokens),
// and what the questions look like (do they point to their answer documents?).
//
// Run: pnpm explore
import { writeFile } from "node:fs/promises";
import { loadQuestions, streamDocuments } from "../src/data.ts";
import { countTokens } from "../src/tokens.ts";

const SAMPLE_PER_SOURCE = 300; // exact token counts on a random sample; the rest is estimated
const EMBED_LIMIT = 8191; // max tokens per input for OpenAI embedding models

// ---------- documents ----------
type SourceStats = { lengths: number[]; sample: string[]; seen: number; example?: { title: string; content: string } };
const bySource = new Map<string, SourceStats>();
const allIds = new Set<string>();

const started = Date.now();
for await (const batch of streamDocuments()) {
  for (const doc of batch) {
    const source = doc.source_type ?? "unknown";
    const content = doc.content ?? "";
    let s = bySource.get(source);
    if (!s) {
      s = { lengths: [], sample: [], seen: 0, example: { title: doc.title ?? "", content: content.slice(0, 600) } };
      bySource.set(source, s);
    }
    s.lengths.push(content.length);
    s.seen++;
    // Reservoir sampling: keeps a fair random sample without knowing the total in advance.
    if (s.sample.length < SAMPLE_PER_SOURCE) s.sample.push(content);
    else {
      const j = Math.floor(Math.random() * s.seen);
      if (j < SAMPLE_PER_SOURCE) s.sample[j] = content;
    }
    if (doc.doc_id) allIds.add(doc.doc_id);
  }
  process.stdout.write(`\rread ${allIds.size.toLocaleString()} documents...`);
}
console.log(` done in ${((Date.now() - started) / 1000).toFixed(0)}s\n`);

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;

const sourceRows = [...bySource.entries()]
  .sort((a, b) => b[1].lengths.length - a[1].lengths.length)
  .map(([source, s]) => {
    // Measure characters-per-token on the sample, then use it to estimate tokens for every doc.
    let sampleChars = 0, sampleTokens = 0;
    const sampleTokenCounts: number[] = [];
    for (const text of s.sample) {
      const t = countTokens(text);
      sampleChars += text.length;
      sampleTokens += t;
      sampleTokenCounts.push(t);
    }
    const charsPerToken = sampleTokens ? sampleChars / sampleTokens : 4;
    const tokens = s.lengths.map((c) => Math.round(c / charsPerToken)).sort((a, b) => a - b);
    const total = tokens.reduce((a, b) => a + b, 0);
    return {
      source,
      docs: tokens.length,
      charsPerToken: +charsPerToken.toFixed(2),
      meanTokens: Math.round(total / tokens.length),
      medianTokens: pct(tokens, 0.5),
      p90Tokens: pct(tokens, 0.9),
      maxTokens: tokens.at(-1) ?? 0,
      over512: +(tokens.filter((t) => t > 512).length / tokens.length * 100).toFixed(1),
      overEmbedLimit: tokens.filter((t) => t > EMBED_LIMIT).length,
      emptyDocs: s.lengths.filter((c) => c === 0).length,
      totalTokens: total,
      example: s.example,
    };
  });

const totalDocs = sourceRows.reduce((a, r) => a + r.docs, 0);
const totalTokens = sourceRows.reduce((a, r) => a + r.totalTokens, 0);

console.log("DOCUMENTS PER SOURCE (token numbers are estimates calibrated on a sample)");
console.table(sourceRows.map(({ example, totalTokens, ...r }) => ({ ...r, "share %": +(r.docs / totalDocs * 100).toFixed(1) })));
console.log(`Total: ${totalDocs.toLocaleString()} docs, ~${(totalTokens / 1e6).toFixed(0)}M tokens`);

// Approximate list prices per 1M tokens: check https://openai.com/api/pricing before relying on these.
const PRICES = { "text-embedding-3-small": 0.02, "text-embedding-3-large": 0.13 };
console.log("\nROUGH COST TO EMBED EVERYTHING ONCE (list price, no batch discount):");
for (const [model, price] of Object.entries(PRICES)) {
  console.log(`  ${model}: ~$${(totalTokens / 1e6 * price).toFixed(2)}`);
}

// ---------- questions ----------
const questions = await loadQuestions();
const count = <T,>(items: T[]) => {
  const m = new Map<string, number>();
  for (const i of items) m.set(String(i), (m.get(String(i)) ?? 0) + 1);
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]));
};
const expected = questions.flatMap((q) => q.expected_doc_ids);
const missing = expected.filter((id) => !allIds.has(id));

console.log(`\nQUESTIONS: ${questions.length}`);
console.log("by type:", count(questions.map((q) => q.question_type)));
console.log("by answer source:", count(questions.flatMap((q) => q.source_types)));
console.log("number of expected docs per question:", count(questions.map((q) => q.expected_doc_ids.length)));
console.log(`expected doc ids: ${expected.length}, found in corpus: ${expected.length - missing.length}, missing: ${missing.length}`);
console.log("questions with no expected docs, by type:",
  count(questions.filter((q) => q.expected_doc_ids.length === 0).map((q) => q.question_type)));

console.log("\nONE EXAMPLE PER SOURCE (first 600 chars):");
for (const r of sourceRows) {
  console.log(`\n--- ${r.source}: ${r.example?.title}\n${r.example?.content}`);
}

await writeFile("data/explore.json", JSON.stringify({ sourceRows, totalDocs, totalTokens, questions: {
  total: questions.length,
  byType: count(questions.map((q) => q.question_type)),
  bySource: count(questions.flatMap((q) => q.source_types)),
  expectedPerQuestion: count(questions.map((q) => q.expected_doc_ids.length)),
  missingExpectedIds: missing.length,
} }, null, 2));
console.log("\nSaved numbers to data/explore.json");
