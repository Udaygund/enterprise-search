// Persistent embedding cache: every text is embedded (and paid for) at most once.
//
// Key   = SHA-256 of (model + text). Any experiment, subset or the final full run
//         that needs the same text finds it here.
// Value = the full-size vector (1536 numbers for text-embedding-3-small), stored
//         as float32 bytes. Smaller sizes (512, 256) are made from it for free
//         by truncating and re-normalizing (see shorten()).
//
// Storage: one SQLite file per model in data/cache/ (gitignored). The full corpus
// at 512-token chunks is about 1.4M vectors × 6 KB ≈ 9 GB on disk, which is fine for disk but not for RAM.
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../config.ts";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const FULL_DIMS = 1536;

export function cacheKey(model: string, text: string): string {
  return createHash("sha256").update(model).update("\n").update(text).digest("hex");
}

export function cachePath(model: string): string {
  return path.join(config.DATA_DIR, "cache", `embeddings__${model}.sqlite`);
}

/** Truncates a vector to `dims` numbers and rescales it to length 1 (the
 *  "Matryoshka" property of text-embedding-3: this equals asking the API for `dims`). */
export function shorten(vec: Float32Array, dims: number): Float32Array {
  if (dims >= vec.length) return vec;
  const out = vec.slice(0, dims);
  let norm = 0;
  for (const x of out) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < out.length; i++) out[i] = out[i]! / norm;
  return out;
}

export class EmbeddingCache {
  private db: DatabaseSync;
  private getStmt;
  private hasStmt;
  private putStmt;

  constructor(readonly model: string = EMBEDDING_MODEL, readOnly = false) {
    const file = cachePath(model);
    mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file, { readOnly });
    if (!readOnly) {
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("CREATE TABLE IF NOT EXISTS embeddings (key TEXT PRIMARY KEY, dims INTEGER NOT NULL, vec BLOB NOT NULL, created_at TEXT NOT NULL)");
    }
    this.getStmt = this.db.prepare("SELECT vec FROM embeddings WHERE key = ?");
    this.hasStmt = this.db.prepare("SELECT 1 FROM embeddings WHERE key = ?");
    this.putStmt = readOnly ? null : this.db.prepare("INSERT OR IGNORE INTO embeddings (key, dims, vec, created_at) VALUES (?, ?, ?, ?)");
  }

  has(text: string): boolean {
    return this.hasStmt.get(cacheKey(this.model, text)) !== undefined;
  }

  get(text: string): Float32Array | undefined {
    const row = this.getStmt.get(cacheKey(this.model, text)) as { vec: Uint8Array } | undefined;
    if (!row) return undefined;
    // Copy into an aligned buffer: SQLite's bytes may not start on a 4-byte boundary.
    return new Float32Array(row.vec.slice().buffer);
  }

  /** Stores many vectors in one transaction (much faster than one by one). */
  putMany(items: { key: string; vec: Float32Array }[]): void {
    if (!this.putStmt) throw new Error("cache opened read-only");
    const now = new Date().toISOString();
    this.db.exec("BEGIN");
    try {
      for (const { key, vec } of items) {
        this.putStmt.run(key, vec.length, new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength), now);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM embeddings").get() as { n: number }).n;
  }

  close(): void {
    this.db.close();
  }
}
