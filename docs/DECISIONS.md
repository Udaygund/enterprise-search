# Decisions

Each entry: the question, the options considered, the evidence, and the choice.
Numbers come from `evals/RESULTS.md` unless stated otherwise.

---

## D1. Work on a 50K subset first, then confirm on the full corpus (2026-12-06)

**Question:** The full corpus is 511,962 documents and about 613M tokens. Embedding it once costs about $12 (text-embedding-3-small, list price) and its vectors would need about 18 GB of RAM at 3,072 dimensions. This Mac has 8 GB.

**Options:** (A) a subset only; (B) the full corpus only; (A then B) run every experiment on a subset, then run the winning setup once on the full corpus.

**Choice:** A then B, with an initial API budget of $5 (`evals/budget.json`).

**Why:** Experiments on the subset cost about $1 each, and the full-corpus run gives an honest final number. Onyx's corpus-scaling study on this dataset ([blog](https://onyx.app/blog/retrieval-corpus-scaling)) shows recall falls as the corpus grows: vector search recall@10 went from 81.3% at 5k docs to 40.7% at 510k, and BM25 from 85.0% to 55.7%. So subset numbers will be optimistic, and only the full run is comparable with the leaderboard.

## D2. How the subset is built (2026-12-06)

- **All 722 gold documents** (the documents any question needs, from dev and test alike), so every question stays answerable.
- **49,278 sampled documents**, stratified by source: each source keeps its share of the full corpus (Slack 56%, Gmail 24%, ...). A plain random sample could under-sample small sources by chance.
- **Seeded** (seed 42, `src/random.ts`), so `pnpm subset` always rebuilds the same subset. The sorted ID list (`datasets/subset-50k.ids.txt`) and its SHA-256 are committed, and every eval result records that hash.
- Size: 50,000 IDs / 50,001 rows (see D4), exactly **60,470,977 tokens** (cl100k_base, title + content).

Caveat: gold documents are about 1.4% of the subset but only about 0.14% of the full corpus. The subset is "easier" than the real thing, which is another reason for the full run.

## D3. Question split (2026-12-06)

- **Answerable** (470 questions with expected docs): split **40% dev (188) / 60% test (282)**, stratified by `question_type`, seed 42 (`evals/splits/questions.json`).
- **Unanswerable** (30: `info_not_found` 20, `high_level` 10): excluded from retrieval scoring and kept for abstention tests in Phase 6.
- The test split is held out: `pnpm eval --split test` refuses to run without `--final`.
- Why 40/60 and not a small dev set: small categories (8 to 12 dev questions) are already noisy, and a 282-question test set gives a tighter final number.

## D4. Data quirks found (2026-12-06)

- **4 doc_ids are each used by two different documents** (different titles and content; one pair is a gold Jira doc). All 511,962 rows are kept, results are compared by `doc_id`, and finding either copy counts. Dropping one copy could have silently deleted a gold document.
- **The parquet file is a single 2.5 GB row group**, so it is read in 20,000-row slices (`src/data.ts`) to keep memory at about 0.5 GB.
- **Some documents contain the literal text `<|endoftext|>`.** The token counter treats it as normal text. Watch for this when sending text to the embedding API.

## D5. Eval harness and metrics (2026-12-06)

- **Document-level** metrics: chunk results are merged into documents (each document counted once, at its best chunk's rank), because the benchmark's gold labels are documents.
- **Recall@k** for k = 1, 3, 5, 10, 20, 50, 100; **Hit@k**; **MRR**; **latency** p50/p95/p99 per stage and in total, measured one query at a time.
- Broken down **by question type** and **by source**.
- Every result file stores the config, git commit, corpus ID hash, per-question gold ranks (for error analysis) and cost.

## D6. BM25 baseline (2026-12-06)

- SQLite FTS5 `bm25()` (k1 = 1.2, b = 0.75), Porter stemming, a contentless index over title + content of **whole documents**, and English stopwords removed from the query. It's a standard, well-tested implementation, so it makes a trustworthy reference point.
- **Result (subset, dev):** recall@10 86.8%, MRR 0.797, p95 118 ms. The weakest type is `semantic` (recall@10 74%, MRR 0.56): questions phrased without the document's words. That is exactly where dense embeddings should help.
- **Result (full 511,962 docs, dev):** recall@10 69.8%, MRR 0.652, p50 726 ms, p95 1,593 ms, p99 1,984 ms. Going 10× larger costs 17 points of recall@10. `semantic` drops most (74% → 42%), `project_related` too (90% → 62%). Same pattern as Onyx's study (BM25 85% → 56% from 5k to 510k).
- The full-corpus latency is too high for an interactive product: every query is an OR of about 20 words, and common words match much of the corpus. Hybrid and rerank latency will be measured against this.
- Subset reproducibility was checked by rebuilding from scratch: identical `idsSha256`.
- Evals run under `caffeinate -i` (`pnpm eval`): an overnight run where the Mac went to sleep produced a fake 15-minute p99.
- Not yet tuned (the title weight and plain vs Porter are cheap to test later). Phase 4 re-implements BM25 as sparse vectors in Qdrant for hybrid search.
