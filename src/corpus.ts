// A "corpus" is the set of documents we search over:
//   "full"        → all 511,962 documents (read straight from the parquet file)
//   "subset-50k"  → the reproducible 50K subset (data/processed/subset-50k.jsonl)
// Both are read the same way, so every retriever and eval works on either.
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { streamFullDocuments } from "./data.ts";
import { PROCESSED_DIR } from "./paths.ts";
import { DocumentSchema, type Doc } from "./types.ts";

export type CorpusName = "full" | `subset-${string}`;

export function subsetFile(name: string): string {
  return path.join(PROCESSED_DIR, `${name}.jsonl`);
}

/** Yields documents in batches of up to `batchSize`. */
export async function* streamCorpus(name: CorpusName, batchSize = 2000): AsyncGenerator<Doc[]> {
  if (name === "full") {
    yield* streamFullDocuments();
    return;
  }
  const file = subsetFile(name);
  if (!existsSync(file)) throw new Error(`${file} not found. Run: pnpm subset`);
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  let batch: Doc[] = [];
  for await (const line of lines) {
    if (!line) continue;
    batch.push(DocumentSchema.parse(JSON.parse(line)));
    if (batch.length >= batchSize) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}
