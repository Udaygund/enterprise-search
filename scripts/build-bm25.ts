// Builds the BM25 (keyword search) index for a corpus.
// Run: pnpm bm25:build --corpus subset-50k --tokenizer porter
import { parseArgs } from "node:util";
import type { CorpusName } from "../src/corpus.ts";
import { buildBm25Index } from "../src/retrieval/bm25-sqlite.ts";

const { values } = parseArgs({
  options: { corpus: { type: "string", default: "subset-50k" }, tokenizer: { type: "string", default: "porter" } },
});
const tokenizer = values.tokenizer === "plain" ? "plain" : "porter";
const started = Date.now();
const file = await buildBm25Index(values.corpus as CorpusName, tokenizer);
console.log(`built ${file} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
