// Phase 1: split the questions into a dev set and a held-out test set.
//
// - dev  (40%): used while experimenting; look at it as often as you like.
// - test (60%): run ONCE at the very end (Phase 9). If we tuned on it, the final
//   number would be too optimistic (we'd have "studied for the exam").
// - unanswerable: questions with no expected documents (info_not_found, high_level).
//   Search can't be scored on them; they're used later to test "I don't know" answers.
//
// The split is stratified by question_type so both sets have the same mix,
// and seeded so it's identical on every run.
//
// Run: pnpm split [--seed 42] [--dev 0.4]
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadQuestions } from "../src/data.ts";
import { SPLITS_FILE } from "../src/paths.ts";
import { seededRandom, shuffled } from "../src/random.ts";

const { values } = parseArgs({
  options: { seed: { type: "string", default: "42" }, dev: { type: "string", default: "0.4" } },
});
const seed = Number(values.seed);
const devFraction = Number(values.dev);

const questions = await loadQuestions();
const answerable = questions.filter((q) => q.expected_doc_ids.length > 0);
const unanswerable = questions.filter((q) => q.expected_doc_ids.length === 0);

const rand = seededRandom(seed);
const byType = new Map<string, string[]>();
for (const q of answerable) {
  if (!byType.has(q.question_type)) byType.set(q.question_type, []);
  byType.get(q.question_type)!.push(q.question_id);
}

const dev: string[] = [];
const test: string[] = [];
const perType: Record<string, { dev: number; test: number }> = {};
for (const type of [...byType.keys()].sort()) {
  const ids = shuffled(byType.get(type)!.sort(), rand);
  const nDev = Math.round(ids.length * devFraction);
  dev.push(...ids.slice(0, nDev));
  test.push(...ids.slice(nDev));
  perType[type] = { dev: nDev, test: ids.length - nDev };
}

const split = {
  seed,
  devFraction,
  counts: { dev: dev.length, test: test.length, unanswerable: unanswerable.length },
  perType,
  dev: dev.sort(),
  test: test.sort(),
  unanswerable: unanswerable.map((q) => q.question_id).sort(),
};
await mkdir(path.dirname(SPLITS_FILE), { recursive: true });
await writeFile(SPLITS_FILE, JSON.stringify(split, null, 2) + "\n");
console.table(perType);
console.log(split.counts, `→ ${SPLITS_FILE}`);
