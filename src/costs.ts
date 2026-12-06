// Tracks money spent on APIs, so experiments stay inside the budget.
//
// - evals/budget.json   the spending limit (committed)
// - evals/costs.jsonl   one line per paid job (committed): what, how many tokens, how much
//
// Paid scripts must call checkBudget() with an estimate BEFORE calling the API,
// and recordCost() after. checkBudget() refuses to go over the limit unless the
// script is run with --approve-over-budget (which you only do after agreeing).
import { existsSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { COSTS_FILE } from "./paths.ts";

const BUDGET_FILE = path.join("evals", "budget.json");

/** USD per 1M input tokens. Batch API jobs cost 50% less.
 *  Re-check https://platform.openai.com/docs/pricing before any paid run. */
export const EMBEDDING_PRICES = {
  "text-embedding-3-small": 0.02,
  "text-embedding-3-large": 0.13,
} as const;
export type EmbeddingModel = keyof typeof EMBEDDING_PRICES;

export type CostEntry = {
  at: string; // ISO timestamp
  job: string; // e.g. "embed subset-50k chunks-512"
  model: string;
  tokens: number;
  usd: number;
  batch: boolean;
  note?: string;
};

export function estimateEmbeddingUsd(tokens: number, model: EmbeddingModel, batch: boolean): number {
  return (tokens / 1e6) * EMBEDDING_PRICES[model] * (batch ? 0.5 : 1);
}

export async function readLedger(): Promise<CostEntry[]> {
  if (!existsSync(COSTS_FILE)) return [];
  const text = await readFile(COSTS_FILE, "utf8");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as CostEntry);
}

export async function totalSpent(): Promise<number> {
  return (await readLedger()).reduce((a, e) => a + e.usd, 0);
}

export async function budgetLimit(): Promise<number> {
  return (JSON.parse(await readFile(BUDGET_FILE, "utf8")) as { limitUsd: number }).limitUsd;
}

/** Throws if spent + estimate would exceed the budget (unless explicitly approved). */
export async function checkBudget(estimateUsd: number, approvedOverBudget = false): Promise<void> {
  const spent = await totalSpent();
  const limit = await budgetLimit();
  const after = spent + estimateUsd;
  console.log(`Budget: spent $${spent.toFixed(2)} + this job ~$${estimateUsd.toFixed(2)} = $${after.toFixed(2)} of $${limit.toFixed(2)}`);
  if (after > limit && !approvedOverBudget) {
    throw new Error(`This job would exceed the $${limit} budget. Ask for approval, then re-run with --approve-over-budget.`);
  }
}

export async function recordCost(entry: Omit<CostEntry, "at">): Promise<void> {
  await appendFile(COSTS_FILE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}
