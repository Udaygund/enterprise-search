// PAID (tiny): embeds the benchmark questions so dense search can run.
// All 500 questions together are about 18K tokens (well under $0.01), sent with
// the normal (non-batch) API in one request, and cached like chunk embeddings.
//
// Run: pnpm embed:queries            (dry run: shows tokens and cost)
//      pnpm embed:queries --approve  (spends money)
import { parseArgs } from "node:util";
import OpenAI from "openai";
import { requireSetting } from "../src/config.ts";
import { checkBudget, estimateEmbeddingUsd, recordCost, type EmbeddingModel } from "../src/costs.ts";
import { loadQuestions } from "../src/data.ts";
import { EMBEDDING_MODEL, EmbeddingCache, FULL_DIMS, cacheKey } from "../src/embeddings/cache.ts";
import { sanitizeForEmbedding } from "../src/chunking/chunker.ts";
import { countTokens } from "../src/tokens.ts";

const { values } = parseArgs({ options: { approve: { type: "boolean", default: false } } });
const model = EMBEDDING_MODEL as EmbeddingModel;

const texts = [...new Set((await loadQuestions()).map((q) => sanitizeForEmbedding(q.question)))];
const cache = new EmbeddingCache(model);
const missing = texts.filter((t) => !cache.has(t));
const tokens = missing.reduce((a, t) => a + countTokens(t), 0);
const estimate = estimateEmbeddingUsd(tokens, model, false);
console.log(`${texts.length} questions, ${missing.length} not cached, ${tokens.toLocaleString()} tokens, ~$${estimate.toFixed(5)}`);
if (!missing.length) process.exit(0);
await checkBudget(estimate);
if (!values.approve) {
  console.log("Not sent: paid operation. Re-run with --approve once you've agreed to the cost.");
  process.exit(0);
}

const openai = new OpenAI({ apiKey: requireSetting("OPENAI_API_KEY") });
const res = await openai.embeddings.create({ model, input: missing });
const items = res.data.map((d) => {
  if (d.embedding.length !== FULL_DIMS) throw new Error(`unexpected vector size ${d.embedding.length}`);
  return { key: cacheKey(model, missing[d.index]!), vec: Float32Array.from(d.embedding) };
});
cache.putMany(items);
cache.close();
const billed = res.usage.prompt_tokens;
const usd = estimateEmbeddingUsd(billed, model, false);
await recordCost({ job: "embed benchmark questions", model, tokens: billed, usd, batch: false });
console.log(`stored ${items.length} question vectors; billed ${billed} tokens ($${usd.toFixed(5)})`);
