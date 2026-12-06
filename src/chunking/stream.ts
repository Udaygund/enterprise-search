// Chunks a whole corpus, and saves the chunks to a file so every later step
// (batch planning, indexing, evals) uses exactly the same chunks.
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { streamCorpus, type CorpusName } from "../corpus.ts";
import { PROCESSED_DIR } from "../paths.ts";
import { chunkConfig } from "./configs.ts";
import { chunkDocument, type Chunk } from "./chunker.ts";

export function chunksFile(corpus: CorpusName, chunkCfg: string): string {
  return path.join(PROCESSED_DIR, "chunks", `${corpus}__${chunkCfg}.jsonl`);
}

/** Chunks every document of the corpus and writes them to chunksFile(). */
export async function writeChunks(corpus: CorpusName, chunkCfg: string): Promise<{ docs: number; chunks: number; tokens: number }> {
  const opts = chunkConfig(chunkCfg);
  const file = chunksFile(corpus, chunkCfg);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.partial`; // renamed at the end, so a crash never leaves a half file that looks finished
  const out = createWriteStream(tmp);
  // 4 doc_ids are shared by two documents: the second copy gets the key "<id>~2".
  const seen = new Map<string, number>();
  let docs = 0, chunks = 0, tokens = 0;
  for await (const batch of streamCorpus(corpus)) {
    for (const doc of batch) {
      const n = (seen.get(doc.doc_id) ?? 0) + 1;
      seen.set(doc.doc_id, n);
      const key = n === 1 ? doc.doc_id : `${doc.doc_id}~${n}`;
      for (const c of chunkDocument(doc, opts, key)) {
        if (!out.write(JSON.stringify(c) + "\n")) await new Promise((r) => out.once("drain", r));
        chunks++;
        tokens += c.tokens;
      }
      docs++;
    }
    process.stdout.write(`\rchunked ${docs.toLocaleString()} docs → ${chunks.toLocaleString()} chunks`);
  }
  await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  await rename(tmp, file);
  process.stdout.write("\n");
  return { docs, chunks, tokens };
}

/** Reads chunks back, in batches. Chunks the corpus first if needed. */
export async function* streamChunks(corpus: CorpusName, chunkCfg: string, batchSize = 2000): AsyncGenerator<Chunk[]> {
  const file = chunksFile(corpus, chunkCfg);
  if (!existsSync(file)) await writeChunks(corpus, chunkCfg);
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  let batch: Chunk[] = [];
  for await (const line of lines) {
    if (!line) continue;
    batch.push(JSON.parse(line) as Chunk);
    if (batch.length >= batchSize) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}
