// Reads the EnterpriseRAG-Bench parquet files.
// The documents file is 1.4 GB, so documents are streamed one row group
// at a time instead of loading everything into memory at once.
import path from "node:path";
import { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { RAW_DIR } from "./paths.ts";
import { DocumentSchema, QuestionSchema, type Doc, type Question } from "./types.ts";

const RAW = RAW_DIR;
export const QUESTIONS_FILE = path.join(RAW, "questions.parquet");
export const DOCUMENTS_FILE = path.join(RAW, "documents.parquet");

export async function loadQuestions(): Promise<Question[]> {
  const file = await asyncBufferFromFile(QUESTIONS_FILE);
  const rows = await parquetReadObjects({ file });
  return rows.map((row) => QuestionSchema.parse(row));
}

/** How many rows to decode at a time. The file is ONE 2.5 GB parquet row group,
 *  so we read it in row slices to keep memory low (~0.5 GB). */
const SLICE_ROWS = 20_000;

/** Yields every row of the documents file, in slices of SLICE_ROWS. */
export async function* streamDocuments(
  columns?: (keyof Doc)[],
): AsyncGenerator<Partial<Doc>[]> {
  const file = await asyncBufferFromFile(DOCUMENTS_FILE);
  const metadata = await parquetMetadataAsync(file);
  const total = Number(metadata.num_rows);
  for (let rowStart = 0; rowStart < total; rowStart += SLICE_ROWS) {
    const rowEnd = Math.min(total, rowStart + SLICE_ROWS);
    yield (await parquetReadObjects({ file, metadata, columns, rowStart, rowEnd })) as Partial<Doc>[];
  }
}

/** Every document with all columns, validated.
 *  Note: 4 doc_ids are used by two *different* documents each (an ID collision
 *  in the dataset; one of them is a gold doc). We keep all 511,962 rows; results
 *  are compared by doc_id, so finding either copy counts. See docs/DATA.md. */
export async function* streamFullDocuments(): AsyncGenerator<Doc[]> {
  for await (const batch of streamDocuments()) {
    yield batch.map((row) => DocumentSchema.parse(row));
  }
}
