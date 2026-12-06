// Where files live. data/ is gitignored (big, re-creatable);
// datasets/ and evals/ are committed (small, needed to reproduce results).
import path from "node:path";
import { config } from "./config.ts";

export const RAW_DIR = path.join(config.DATA_DIR, "raw");
export const PROCESSED_DIR = path.join(config.DATA_DIR, "processed");
export const INDEX_DIR = path.join(config.DATA_DIR, "index");

export const DATASETS_DIR = "datasets"; // subset manifests + id lists (committed)
export const SPLITS_FILE = path.join("evals", "splits", "questions.json");
export const RESULTS_DIR = path.join("evals", "results");
export const COSTS_FILE = path.join("evals", "costs.jsonl");

/** The Hugging Face commit the raw files were downloaded from (for reproducibility). */
export const DATASET_REPO = "onyx-dot-app/EnterpriseRAG-Bench";
export const DATASET_REVISION = "69916e31c68aa5963c00248fd7f0bc12d04fd235";
