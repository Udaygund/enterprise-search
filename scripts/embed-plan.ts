// FREE: shows exactly how many tokens still need embedding and what it would cost.
// Nothing is sent to OpenAI.
//
// Run: pnpm embed:plan --corpus subset-5k --chunks c512           (estimate only)
//      pnpm embed:plan --corpus subset-5k --chunks c512 --write   (also write batch files)
import { parseArgs } from "node:util";
import type { CorpusName } from "../src/corpus.ts";
import { budgetLimit, totalSpent, type EmbeddingModel } from "../src/costs.ts";
import { EMBEDDING_MODEL } from "../src/embeddings/cache.ts";
import { LIMITS } from "../src/embeddings/limits.ts";
import { makePlan } from "../src/embeddings/plan.ts";

const { values } = parseArgs({
  options: {
    corpus: { type: "string", default: "subset-5k" },
    chunks: { type: "string", default: "c512" },
    "queue-limit": { type: "string", default: String(LIMITS.defaultQueueTokenLimit) },
    write: { type: "boolean", default: false },
  },
});

const plan = await makePlan({
  corpus: values.corpus as CorpusName,
  chunks: values.chunks,
  model: EMBEDDING_MODEL as EmbeddingModel,
  queueTokenLimit: Number(values["queue-limit"]),
  write: values.write,
});

const fmt = (n: number) => n.toLocaleString();
console.log(`\nPlan ${plan.planId}`);
console.log(`  chunks: ${fmt(plan.totalChunks)} (${fmt(plan.totalChunkTokens)} tokens incl. overlap + headers)`);
console.log(`  unique texts: ${fmt(plan.uniqueTexts)}, already cached: ${fmt(plan.alreadyCached)}`);
console.log(`  TO EMBED: ${fmt(plan.toEmbed.texts)} texts, ${fmt(plan.toEmbed.tokens)} tokens`);
console.log(`  estimated cost: $${plan.estimateUsd.batch.toFixed(4)} with Batch API ($${plan.estimateUsd.standard.toFixed(4)} without)`);
console.log(`  batches: ${plan.batches.length} (queue limit ${fmt(plan.queueTokenLimit)} tokens per batch)`);
for (const b of plan.batches) {
  console.log(`    ${b.inputs} inputs, ${b.requests} requests, ${fmt(b.tokens)} tokens, ${(b.bytes / 1e6).toFixed(1)} MB`);
}
const spent = await totalSpent();
console.log(`  budget: spent $${spent.toFixed(2)} of $${(await budgetLimit()).toFixed(2)}`);
console.log(values.write ? `  batch files written to data/batches/${plan.planId}/` : "  (estimate only; add --write to create batch files)");
