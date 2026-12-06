# Enterprise Search: My Roadmap & Progress

> **Start here every time you come back.** Check "Where I am right now", do the current task, then tick it off and add a line to the session log at the bottom.

---

## 👉 Where I am right now

**Current step:** Phase 3. All the code is built and tested; **waiting for approval to spend** on embeddings (about $1.93 for all three chunk sizes on 5K/16K/50K). Interview prep: `docs/INTERVIEW_GUIDE.md`.

**Waiting on:** OpenAI credits (the account balance is $0, so the warm-up `search.ts` can't run yet) and Docker Desktop being open (for Qdrant).

---

## ✅ Progress checklist

- [x] Pick the project and get a roadmap (Oct 18)
- [x] Switch the plan from Python to TypeScript (Oct 18)
- [x] Learn what embeddings and cosine similarity are (Oct 18)
- [x] Create the project folder `/Users/udaygund/enterprise-search` (Oct 25)
- [ ] Warm-up: tiny semantic search script (code written Dec 3; needs OpenAI credits to run)
- [x] Phase 0: Setup and data exploration (Dec 3; summary in `docs/DATA.md`; Qdrant not started yet)
- [x] Phase 1: Ingestion → reproducible 50K subset + dev/test split (Dec 6)
- [x] Phase 2: Eval harness + BM25 baseline on subset and full corpus (Dec 7; see `evals/RESULTS.md`)
- [ ] Phase 3: Chunking + embeddings (first working search) ← YOU ARE HERE
- [ ] Phase 4: Keyword (sparse) + hybrid search in Qdrant
- [ ] Phase 5: Reranking with Cohere
- [ ] Phase 6: Answers with enforced citations
- [ ] Phase 7: Web API + Arize Phoenix tracing
- [ ] Phase 8: Docker + Cloud Run + load testing
- [ ] Phase 9: Final evals + README + DECISIONS.md + demo video

---

## 🎯 What I'm building (in one paragraph)

A company has thousands of Slack messages, emails, Jira tickets, Confluence pages and Drive files. An employee asks a question, like *"When is the payment feature launching?"*. My program **searches** those documents, has an AI **write the answer**, and **shows where each fact came from** (for example *"Source: Jira PAY-42"*). That's called **RAG** (Retrieval-Augmented Generation): an open-book exam for the AI.

**What makes it impressive to hiring managers:** every design choice (chunk size, embedding model, Qdrant settings, how citations are enforced) is backed by an **eval number** and written down in `docs/DECISIONS.md`.


---

## 🧪 Current task: Warm-up (tiny semantic search)

**Goal:** see embeddings and cosine similarity actually work, in about 40 lines of TypeScript.

### What the script does
1. Has about **8 sentences** typed straight into the code, on different topics. For example:
   - "To reset your password, click 'Forgot password' on the login page."
   - "Employees get 20 days of paid vacation per year."
   - "The main database server went down at 3am on Tuesday."
   - "The new mobile app launches next month."
   - "Lunch is served in the cafeteria from 12 to 2."
   - "Ticket PAY-42 tracks the payment page bug."
   - (add 2 more of your own)
2. Sends all sentences to OpenAI's `text-embedding-3-large` model, which gives back a list of 3,072 numbers per sentence (its **embedding**).
3. Embeds one **question**, for example `"I can't log in"`.
4. Compares the question with each sentence using a `cosineSimilarity(a, b)` function **that I write myself**.
5. Prints the sentences sorted from most similar to least similar, with their scores.

### Setup commands
```bash
cd /Users/udaygund/enterprise-search
pnpm init
pnpm add openai
pnpm add -D tsx typescript
```
Create a `.env` file containing:
```
OPENAI_API_KEY=sk-...your key...
```
⚠️ Never paste the key into the code, and never commit `.env` to git. Add `.env` to `.gitignore`.

Run the script with:
```bash
pnpm tsx --env-file=.env search.ts
```

### Hints
- One API call can embed many texts at once: pass an **array** as `input` to `openai.embeddings.create({ model, input })`.
- The result is in `response.data[i].embedding`, in the same order as your input.
- Cosine similarity formula:
  ```
  cosine = (a · b) / (|a| × |b|)
  ```
  - `a · b` (dot product) = add up `a[i] * b[i]` for every position
  - `|a|` (length) = square root of (add up `a[i] * a[i]`)
- Check your function by hand first: `[9,1]` vs `[8,2]` should give **0.99**, and `[9,1]` vs `[1,9]` should give **0.22**.

### Experiments to try once it runs
1. Ask a question that shares **no words** with the right sentence (for example "I'm locked out of my account"). Does it still find the password sentence? → That's **semantic search** working.
2. Ask about `"PAY-42"`. Does it struggle? → That's why we add **keyword search** in Phase 4.
3. Look at the scores. Is there a clear gap between the best match and the rest? → **Reranking** (Phase 5) makes that gap bigger.

**Done when:** the script runs, prints a ranked list, and I've tried the 3 experiments.

---

## 📖 Glossary (simple meanings)

| Word | Simple meaning |
|---|---|
| **RAG** | Find relevant documents first, then let the AI answer using them. |
| **Ingestion** | Reading all the files and converting them into one common format. |
| **Chunking** | Cutting long documents into smaller pieces so search works better. |
| **Embedding** | A long list of numbers that represents the *meaning* of a text. Similar meanings get similar numbers. |
| **Cosine similarity** | Measures whether two embeddings "point the same way". 1 = same meaning, 0 = unrelated. Real OpenAI scores: about 0.2–0.4 unrelated, 0.6–0.9 related. |
| **Vector database (Qdrant)** | A database that stores embeddings and quickly finds the closest ones to a question. |
| **Keyword (sparse) search / BM25** | Classic search on exact words. Great for IDs like `PAY-42` and names. |
| **Semantic (dense) search** | Search by meaning using embeddings. Finds "vehicle" when you search "car". |
| **Hybrid search** | Run both searches and merge the results (using **RRF**, Reciprocal Rank Fusion). |
| **Reranking** | A smarter, slower model re-sorts the top ~50 results so the best 5 are on top. |
| **Citation** | A pointer from each answer sentence to the document it came from, like `[S1]`. |
| **Evals** | Tests that score how good the system is. They decide every choice. |
| **Context recall** | Did search *find* the documents that hold the answer? |
| **Context precision** | Of what search returned, how much was actually useful? |
| **Factuality** | Is the final answer correct? |
| **P95 / P99 latency** | 95% (or 99%) of questions are answered within this time. Measures the slow cases. |
| **HNSW** | The algorithm Qdrant uses to search fast. Its settings are `m`, `ef_construct` and `ef`. |

### The whole pipeline in one picture
```
Your docs ──► cut into chunks ──► embed (numbers) ──► store in Qdrant
                                                         │
Question ──► embed ──► search Qdrant (+ keyword search) ─┘
                              │
                              ▼
                 top 50 results ──► rerank ──► best 5
                                                 │
                                                 ▼
                      LLM writes the answer, citing [S1], [S2]
```

---

## 🧰 What I need

**Accounts / API keys:** OpenAI (embeddings), an LLM API (answers), Cohere (rerank, free trial is fine), Qdrant (local Docker now, Qdrant Cloud later), Google Cloud (set a billing alert first!), GitHub.

**Tools on my Mac:** Node.js 22, `pnpm`, Docker Desktop, `gcloud` CLI, Git, VS Code.

**Dataset:** EnterpriseRAG-Bench (synthetic Slack, email, Jira, Confluence and Drive data plus about 500 questions). Read its README first.

**npm packages (add each one only when its phase needs it):**

| Need | Package | Phase |
|---|---|---|
| Embeddings / LLM | `openai` | Warm-up, 6 |
| Validation | `zod` | 0+ |
| Token counting | `js-tiktoken` | 0, 3 |
| Vector DB | `@qdrant/js-client-rest` | 3 |
| Retries / concurrency | `p-retry`, `p-limit` | 3+ |
| Tests | `vitest` | 1+ |
| Reranking | `cohere-ai` | 5 |
| Orchestration (optional) | `@langchain/langgraph` | 6 |
| Web API | `hono` or `fastify` | 7 |
| Tracing | `@opentelemetry/sdk-trace-node`, `@arizeai/openinference-*`, `@arizeai/phoenix-client` | 7 |
| Load testing | `autocannon` or `k6` | 8 |

---

## 🗺️ The full roadmap

Rough total: **4–5 weeks** part-time. After each phase: run evals, write the decision in `docs/DECISIONS.md`.

### Phase 0: Setup and data exploration (1–2 days)
- `pnpm init`, strict `tsconfig.json`, `.env` checked with zod in `src/config.ts`.
- Start Qdrant: `docker run -p 6333:6333 qdrant/qdrant`, then open http://localhost:6333/dashboard.
- Download the dataset. Write `scripts/explore.ts` to answer:
  1. How many documents per source (Slack, email, Jira, Confluence, Drive)?
  2. How long are they (in tokens)?
  3. Do the questions say which documents contain the answer? (Recall and precision evals depend on this!)
- **Done when:** I can write a one-page summary of the data.

### Phase 1: Ingestion (2–3 days)
- One loader per source, all producing the same `Document` (zod schema): `id, source_type, title, text, author, created_at, url/path, parent_id, metadata`.
- Keep Slack threads together; strip email quotes and signatures; for Jira, combine summary, description and comments.
- **Done when:** all docs are in one JSONL file, re-running gives the same result, and each loader has vitest tests.

### Phase 2: Eval harness first (2 days). Don't skip!
- `pnpm eval --config <name>` → writes metrics to `evals/results/<run>.json`.
- Metrics: recall@k, precision@k, MRR, factuality, citation accuracy, P50/P95/P99 latency per stage.
- Split the questions into a **dev set (~100)** to iterate on and a **held-out test set** used only at the very end.
- **Done when:** one command prints a metrics table for any config.

### Phase 3: Chunking + embeddings (3–4 days)
- Try 3 chunking strategies: fixed 512 tokens (overlap 64), structure-aware (per thread/email/ticket/section), structure-aware + a header like `"Source: Jira PROJ-123 | Title: …"`.
- Try embedding sizes 3072 vs 1024 vs 256. **Cache embeddings to disk.** Use `p-limit` to avoid rate limits.
- Store in Qdrant (cosine) with payload `doc_id, chunk_id, source_type, title, url, created_at`.
- Run evals for each option and record the winner, with numbers.

### Phase 4: Keyword + hybrid search (2–3 days)
- Write my own `bm25.ts` (about 50 lines) → named sparse vector with `modifier: "idf"`.
- Hybrid with the Qdrant Query API: prefetch + RRF fusion.
- Compare dense, sparse and hybrid. Find questions where keyword search wins (IDs, names, error codes).
- Tune HNSW `m`, `ef_construct`, `hnsw_ef`, prefetch limit, int8 quantization. Add payload indexes on `source_type` and `created_at`.

### Phase 5: Reranking (1–2 days)
- Hybrid top 50–100 → Cohere Rerank 4.0 Pro → keep the top 5–10.
- Measure precision before and after, and the extra latency. Try pool sizes 25/50/100.

### Phase 6: Answers with enforced citations (3–4 days), the core of the project
1. **Structured output:** the LLM returns `{answer_sentences: [{text, citations: [chunk_id]}]}`, validated with zod.
2. **Validate:** reject citation IDs that weren't retrieved.
3. **Support check:** a cheap LLM checks that each cited chunk really supports its sentence.
4. **Abstain:** if nothing relevant is found, say "I couldn't find this in company documents."
- Map chunk IDs back to document title, URL and source. Eval factuality, citation accuracy and abstention rate.

### Phase 7: Web API + tracing (2 days)
- `POST /query` → `{answer, citations[], latencyBreakdown}` and `GET /health`. zod for request bodies, timeouts, `p-retry`.
- Arize Phoenix in Docker; OpenTelemetry spans for embed, search, rerank and LLM.

### Phase 8: Docker + Cloud Run (1–2 days)
- Multi-stage Dockerfile (`node:22-slim`), secrets in Secret Manager, Qdrant Cloud.
- `gcloud run deploy` with min instances = 1. Load test and report real P95/P99.

### Phase 9: Final evals + write-up (2–3 days)
- Run the held-out test set once.
- README: architecture diagram, results table, latency table, cost per query, limitations.
- `DECISIONS.md`: options considered → eval evidence → choice. Record a 2–3 minute demo video.

### Results table to fill in by the end
| Config | Recall@10 | Precision@5 | Factuality | Citation acc. | P95 (ms) | P99 (ms) |
|---|---|---|---|---|---|---|
| Dense, fixed 512 | | | | | | |
| Dense, structure-aware | | | | | | |
| Hybrid (RRF) | | | | | | |
| Hybrid + Rerank | | | | | | |
| + Citation enforcement | | | | | | |

---

## 📁 Planned folder structure
```
enterprise-search/
├── data/               # raw + processed data (gitignored)
├── src/
│   ├── ingest/         # one loader per source
│   ├── chunking/       # chunking strategies
│   ├── index/          # embeddings + Qdrant upload, bm25.ts
│   ├── retrieval/      # dense, sparse, hybrid, rerank
│   ├── generation/     # prompt + citation enforcement
│   ├── api/            # Hono/Fastify server
│   ├── types.ts        # shared Document / Chunk types (zod)
│   └── config.ts       # .env loading + validation
├── evals/              # eval harness + results/*.json
├── scripts/            # exploration scripts
├── docs/DECISIONS.md   # decision log (most important file!)
├── PROGRESS.md         # this file
├── Dockerfile
└── README.md
```

---

## 🔁 How to pick up where I left off

1. Open this file and read "Where I am right now".
2. Re-read `docs/DECISIONS.md` for the reasoning behind each choice, and `evals/RESULTS.md` for the latest numbers.

---

## 📝 Session log

| Date | What I did | Next |
|---|---|---|
| 2026-10-18 | Got the roadmap, switched to TypeScript, learned embeddings + cosine similarity | Warm-up script |
| 2026-10-25 | Created the project folder and this PROGRESS.md | Warm-up script |
| 2026-12-03 | Wrote the warm-up and Phase 0 (strict TS setup, config, types, parquet reader, `pnpm explore`); downloaded the dataset; wrote `docs/DATA.md` | Pick the corpus size, add OpenAI credits, start Docker |
| 2026-12-07 | Phases 1–2: 50K subset (all 722 gold docs + stratified sample, seed 42, 60.5M tokens), 188 dev / 282 test split, eval harness (recall@k, MRR, latency, per type/source), cost ledger with a $5 budget guard, BM25 baseline. Dev recall@10: 86.8% on the subset, 69.8% on the full corpus | Phase 3: verify embedding prices, cost estimate, then Batch API embeddings |
| 2026-12-07 | Phase 3 built (free parts): 5K/16K subsets (nested), chunker, embedding cache, Batch API planner/submit/collect (gated by --approve), Qdrant v1.20.3 + health check, dense retriever, synthetic memory test (160K × 1536 disk-int8 ≈ 0.7 GB). BM25 on 5K/16K/50K/full: recall@10 92.6/90.6/86.8/69.8%. Wrote docs/INTERVIEW_GUIDE.md | Approve the embedding spend, then embed 5K c512 as a pilot |
