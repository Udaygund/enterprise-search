# The data: EnterpriseRAG-Bench (Phase 0 summary)

Source: https://huggingface.co/datasets/onyx-dot-app/EnterpriseRAG-Bench (MIT license).
A made-up AI-inference company, "Redwood Inference". Numbers below come from `pnpm explore` (saved in `data/explore.json`).

## Documents: 511,962 in total, about 613M tokens

Every document already has the same 4 fields: `doc_id`, `source_type`, `title`, `content`.

| Source | Docs | Share | Median tokens | 90th percentile | Max |
|---|---|---|---|---|---|
| slack | 285,605 | 56% | 809 | 1,235 | 3,163 |
| gmail | 121,390 | 24% | 1,864 | 2,337 | 4,620 |
| linear | 35,308 | 7% | 1,066 | 1,483 | 3,660 |
| google_drive | 25,108 | 5% | 1,620 | 2,115 | 5,241 |
| hubspot | 15,017 | 3% | 703 | 1,013 | 1,939 |
| fireflies | 10,173 | 2% | 2,698 | 3,582 | 10,059 |
| github | 8,052 | 2% | 975 | 1,360 | 2,909 |
| jira | 6,120 | 1% | 1,245 | 1,524 | 2,337 |
| confluence | 5,189 | 1% | 2,166 | 2,823 | 5,620 |

Token counts use the `cl100k_base` tokenizer (the one OpenAI embedding models use), measured exactly on 300 random docs per source and estimated for the rest.

What this means:
- **Almost every document is longer than 512 tokens** (86–100% depending on source), so chunking matters.
- Only **9 documents** (Fireflies meeting transcripts) are longer than the embedding model's 8,191-token limit. Those must be chunked or they'll fail to embed.
- Each source has its own format: Slack is `name: message` lines, Gmail has email headers, Linear/GitHub/Jira/HubSpot/Fireflies have `field:` sections, and Confluence uses Markdown headings. That's useful for structure-aware chunking.

## Questions: 500

| Type | Count | | Type | Count |
|---|---|---|---|---|
| basic | 175 | | conflicting_info | 20 |
| semantic | 125 | | completeness | 20 |
| intra_document_reasoning | 40 | | miscellaneous | 20 |
| project_related | 40 | | info_not_found | 20 |
| constrained | 30 | | high_level | 10 |

- **Every question lists its answer documents** (`expected_doc_ids`), and all 742 of those IDs exist in the corpus. So recall@k and MRR can be measured exactly, without an AI judge.
- 377 questions have exactly 1 answer document; the rest have 2–10.
- 30 questions have no answer documents: `info_not_found` (20, the system should say "I don't know") and `high_level` (10, broad answers).
- Answers come mostly from confluence (114), jira (100), slack (79), github, google_drive, linear (about 60 each). Small sources are asked about far more often than their size suggests.
- Each question also has a `gold_answer` and a list of `answer_facts` for judging the final answers later.

## Cost and size (the big decision for Phase 3)

Embedding all ~613M tokens once, at list prices (check current prices):
- `text-embedding-3-small`: about $12
- `text-embedding-3-large`: about $80

Phase 3 compares several chunking and embedding options, so the total multiplies.
Memory is also a problem: about 1.5M chunks × 3,072 numbers × 4 bytes ≈ 18 GB of vectors, too much for Qdrant on a laptop.

## Data quirks (found in Phase 1)

- 4 `doc_id`s are each shared by two *different* documents (one is a gold Jira doc). All rows are kept; see `docs/DECISIONS.md` D4.
- The documents parquet is one 2.5 GB row group, so `src/data.ts` reads it in 20,000-row slices.
- Some documents contain the literal text `<|endoftext|>`.
- 722 unique gold documents (742 mentions: some documents answer several questions).
