# Enterprise Search

RAG (retrieval-augmented generation) over a simulated company's Slack, email, tickets, docs and meeting notes, with cited answers. TypeScript. Built on [EnterpriseRAG-Bench](https://huggingface.co/datasets/onyx-dot-app/EnterpriseRAG-Bench).

Work in progress: see `PROGRESS.md`. Design choices and their evidence: `docs/DECISIONS.md`. All eval numbers: `evals/RESULTS.md`.

## Reproduce

```bash
pnpm install
# download the dataset (about 1.4 GB) into data/raw/
mkdir -p data/raw
curl -L -o data/raw/questions.parquet https://huggingface.co/datasets/onyx-dot-app/EnterpriseRAG-Bench/resolve/69916e31c68aa5963c00248fd7f0bc12d04fd235/data/questions/test.parquet
curl -L -o data/raw/documents.parquet https://huggingface.co/datasets/onyx-dot-app/EnterpriseRAG-Bench/resolve/69916e31c68aa5963c00248fd7f0bc12d04fd235/data/documents/test.parquet

pnpm explore                         # data statistics → data/explore.json
pnpm subset                          # 50K subset → data/processed/ (+ committed manifest in datasets/)
pnpm split                           # dev/test question split → evals/splits/questions.json
pnpm bm25:build --corpus subset-50k  # keyword index
pnpm bm25:build --corpus full
pnpm eval evals/configs/bm25-subset50k.json
pnpm eval evals/configs/bm25-full.json
pnpm report                          # → evals/RESULTS.md
pnpm costs                           # API spending so far
pnpm test                            # unit tests (metrics)
```
