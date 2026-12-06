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

---

## D7. Cumulative subsets 5K ⊂ 16K ⊂ 50K (2026-12-07)

Following Onyx's corpus-scaling method ([blog](https://onyx.app/blog/retrieval-corpus-scaling)): all gold documents, plus a random sample that grows. Each source is shuffled once (seed 42) and each subset takes a longer prefix of that order, so the subsets are nested by construction. `pnpm subsets:check` verifies this and that each contains all 722 gold docs.

| Subset | Docs | Gold share | Tokens (cl100k) |
|---|---|---|---|
| 5K | 5,000 | 14.4% | 6,231,021 |
| 16K | 16,000 | 4.5% | 19,517,862 |
| 50K | 50,000 | 1.4% | 60,470,977 |
| full | 511,962 | 0.14% | ~613M (estimated) |

Why nested: every embedding bought for 5K is reused by 16K, 50K and the full run, so each chunk is paid for once.

## D8. Chunking (2026-12-07)

- Line-aware packing: lines (Slack messages, email lines, paragraphs) are packed into a chunk up to the token limit, lines longer than the limit are cut by tokens, and whole trailing lines are repeated as overlap (12.5%).
- Every chunk starts with a `[source] title` header, with the title cut to its first line and ≤150 chars. **163 of the 50K documents have huge titles** (up to 3,682 chars, mostly Slack, where the start of the thread was stored as the title). Without the cap, a header alone overflowed a 512-token chunk; the chunker's own size check caught it.
- `<|endoftext|>`-style text is defused (`<| endoftext |>`) before embedding.
- Candidates: c256 / c512 (Onyx used ≤512) / c1024. Chunk counts on 50K: 306,541 / 156,454 / 84,754.

## D9. Embeddings: text-embedding-3-small, Batch API, cache everything (2026-12-07)

- **Batch API:** 50% cheaper ($0.01 instead of $0.02 per 1M tokens), results within 24 h.
- **Limits respected by the planner** (`src/embeddings/limits.ts`, unit-tested in `pack.test.ts`): ≤50,000 embedding inputs per batch, ≤50,000 requests, ≤200 MB per file (190 MB used), ≤2,048 inputs and ≤300K tokens per request (1,000 and 250K used), ≤8,192 tokens per input, and each batch ≤ the queued-token limit (20M at the lowest paid tier; `--queue-limit` if higher). The submitter never queues more than the limit across all plans at once.
- **Persistent cache** (`data/cache/embeddings__text-embedding-3-small.sqlite`): key = SHA-256(model + exact text), value = the full 1536-d vector. Re-planning skips cached texts, so failed or expired batch items are retried automatically and nothing is paid for twice.
- **Dimensions for free:** the 512-d and 256-d variants are made from the cached 1536-d vectors by truncating and re-normalizing (text-embedding-3 is trained for this; the API's `dimensions` parameter does the same).
- **Exact cost before paying** (`pnpm embed:plan`), counted after chunking, overlap and headers:

| Chunks | 5K | 16K | 50K (includes the smaller subsets) |
|---|---|---|---|
| c256 | 6.83M tok, $0.07 | 21.26M, $0.21 | 65.68M, $0.66 |
| c512 | 6.71M tok, $0.07 | 20.89M, $0.21 | 64.58M, $0.65 |
| c1024 | 6.53M tok, $0.07 | 20.34M, $0.20 | 62.85M, $0.63 |

All three chunk sizes on 50K come to about $1.93. The 500 benchmark questions are about 18K tokens (<$0.001).
- **Safety:** paid commands (`embed:submit`, `embed:queries`) do nothing without `--approve`, check the $5 budget (including batches already in flight) first, and log actual billed tokens to `evals/costs.jsonl`.

## D10. Qdrant setup (2026-12-07)

- `qdrant/qdrant:v1.20.3` pinned in `docker-compose.yml`; a Docker-managed volume (faster than a macOS bind mount for memory-mapped files); the container is capped at 3 GB (Docker Desktop VM: 3.83 GB, 8 CPUs).
- `pnpm qdrant:health` checks Docker, the container, `/healthz`, `/readyz` and the version; indexing refuses to start unless it passes.
- Storage modes to compare: `ram` (float32 in RAM) vs `disk-int8` (vectors on disk, int8 copy in RAM, rescoring with the exact vectors). Synthetic scale tests (random vectors, free) measure memory before paying for anything.

## D11. BM25 baseline across corpus sizes (2026-12-07, commit 5a35274)

| Corpus | Recall@10 | MRR | p50 | p95 | Index on disk |
|---|---|---|---|---|---|
| 5K | 92.6% | 0.882 | 7 ms | 13 ms | 17 MB |
| 16K | 90.6% | 0.840 | 22 ms | 39 ms | 44 MB |
| 50K | 86.8% | 0.797 | 67 ms | 123 ms | 127 MB |
| full | 69.8% | 0.652 | 800 ms | 1,688 ms | 1,254 MB |

Semantic questions, recall@10: 82% → 78% → 74% → 42%. Recall decays smoothly with corpus size, as in Onyx's study. This is the bar every paid embedding experiment must beat.
