// An "experiment config" is a small JSON file in evals/configs/ that says
// exactly which corpus and search settings to evaluate. Keeping configs as
// files (in git) means every number in RESULTS.md can be reproduced.
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { CorpusName } from "../src/corpus.ts";
import { openBm25 } from "../src/retrieval/bm25-sqlite.ts";
import type { Retriever } from "../src/retrieval/types.ts";

const Bm25Config = z.object({
  type: z.literal("bm25"),
  tokenizer: z.enum(["porter", "plain"]).default("porter"),
  titleWeight: z.number().positive().default(1),
});

// Later phases add dense, hybrid and rerank configs here.
const RetrieverConfig = z.discriminatedUnion("type", [Bm25Config]);

export const ExperimentSchema = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/, "use lowercase letters, digits and dashes"),
  description: z.string(),
  corpus: z.string().regex(/^(full|subset-[a-z0-9]+)$/),
  retriever: RetrieverConfig,
  k: z.number().int().positive().default(100), // how many results to retrieve per question
});
export type Experiment = z.infer<typeof ExperimentSchema>;

export async function loadExperiment(file: string): Promise<Experiment> {
  return ExperimentSchema.parse(JSON.parse(await readFile(file, "utf8")));
}

export function createRetriever(exp: Experiment): Retriever {
  const corpus = exp.corpus as CorpusName;
  switch (exp.retriever.type) {
    case "bm25":
      return openBm25(corpus, exp.retriever);
  }
}
