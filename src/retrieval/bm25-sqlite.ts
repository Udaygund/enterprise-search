// BM25 keyword search using SQLite's built-in full-text search engine (FTS5).
//
// BM25 in one sentence: a document scores high when it contains the query's
// words, especially rare words (like "PAY-42" or "timebox"), and the score is
// adjusted so long documents don't win just by having more words.
//
// We use FTS5 as a well-tested reference implementation for the baseline.
// Phase 4 adds our own BM25 as sparse vectors inside Qdrant for hybrid search.
//
// The index is "contentless": it stores only the word index, not the text,
// which keeps the full-corpus index small. A side table maps row number → doc_id.
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { streamCorpus, type CorpusName } from "../corpus.ts";
import { INDEX_DIR } from "../paths.ts";
import type { Retriever, SearchResult } from "./types.ts";

export type Bm25Options = {
  /** "porter" = reduce words to their stem (running → run); "plain" = exact words. */
  tokenizer: "porter" | "plain";
  /** How much a match in the title counts compared with one in the content. */
  titleWeight: number;
};

const TOKENIZERS = { porter: "porter unicode61", plain: "unicode61" } as const;

export function bm25IndexPath(corpus: CorpusName, tokenizer: Bm25Options["tokenizer"]): string {
  return path.join(INDEX_DIR, `bm25__${corpus}__${tokenizer}.sqlite`);
}

/** Builds (or rebuilds) the index. Takes seconds for the subset, minutes for the full corpus. */
export async function buildBm25Index(corpus: CorpusName, tokenizer: Bm25Options["tokenizer"]): Promise<string> {
  const file = bm25IndexPath(corpus, tokenizer);
  mkdirSync(INDEX_DIR, { recursive: true });
  rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;");
  db.exec(`CREATE VIRTUAL TABLE docs USING fts5(title, content, content='', tokenize='${TOKENIZERS[tokenizer]}')`);
  db.exec("CREATE TABLE ids (rowid INTEGER PRIMARY KEY, doc_id TEXT NOT NULL)");
  const insertDoc = db.prepare("INSERT INTO docs(rowid, title, content) VALUES (?, ?, ?)");
  const insertId = db.prepare("INSERT INTO ids(rowid, doc_id) VALUES (?, ?)");

  let rowid = 0;
  for await (const batch of streamCorpus(corpus)) {
    db.exec("BEGIN");
    for (const doc of batch) {
      rowid++;
      insertDoc.run(rowid, doc.title, doc.content);
      insertId.run(rowid, doc.doc_id);
    }
    db.exec("COMMIT");
    process.stdout.write(`\rindexed ${rowid.toLocaleString()} docs`);
  }
  process.stdout.write("\noptimizing...\n");
  db.exec("INSERT INTO docs(docs) VALUES ('optimize')"); // merges index segments → faster queries
  db.close();
  return file;
}

// Very common words carry almost no information for BM25 and make queries slower.
const STOPWORDS = new Set(
  ("a an and are as at be but by can did do does for from had has have how i if in into is it its " +
    "me my of on or our so than that the their them then there these they this to was we were what " +
    "when where which who whom why will with would you your").split(" "),
);

/** Turns a question into an FTS5 query: "word1" OR "word2" OR ... */
export function toFtsQuery(question: string): string {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const kept = [...new Set(words.filter((w) => !STOPWORDS.has(w)))];
  return kept.map((w) => `"${w}"`).join(" OR ");
}

export function openBm25(corpus: CorpusName, options: Bm25Options): Retriever {
  const file = bm25IndexPath(corpus, options.tokenizer);
  if (!existsSync(file)) {
    throw new Error(`${file} not found. Run: pnpm bm25:build --corpus ${corpus} --tokenizer ${options.tokenizer}`);
  }
  const db = new DatabaseSync(file, { readOnly: true });
  // Load the rowid → doc_id map into memory once (index = rowid).
  const docIds: string[] = [];
  for (const row of db.prepare("SELECT rowid, doc_id FROM ids").iterate() as Iterable<{ rowid: number; doc_id: string }>) {
    docIds[row.rowid] = row.doc_id;
  }
  // bm25() returns *negative* numbers where lower = better, so we sort ascending
  // and flip the sign so that, like every other retriever, higher = better.
  const query = db.prepare(
    "SELECT rowid, bm25(docs, ?, 1.0) AS score FROM docs WHERE docs MATCH ? ORDER BY score LIMIT ?",
  );

  return {
    async search(question: string, k: number): Promise<SearchResult> {
      const start = performance.now();
      const fts = toFtsQuery(question);
      const rows = fts ? (query.all(options.titleWeight, fts, k) as { rowid: number; score: number }[]) : [];
      const hits = rows.map((r) => ({ docId: docIds[r.rowid]!, score: -r.score }));
      return { hits, timings: { bm25: performance.now() - start } };
    },
    describe: async () => ({ indexFile: file, diskMb: Math.round(statSync(file).size / 1024 ** 2), docs: docIds.length - 1 }),
    close: () => db.close(),
  };
}
