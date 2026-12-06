// Checks that the subsets are cumulative: 5K ⊂ 16K ⊂ 50K (each bigger subset
// contains every document of the smaller one), and that each has all gold docs.
// Run: pnpm subsets:check
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadQuestions } from "../src/data.ts";
import { DATASETS_DIR } from "../src/paths.ts";

const NAMES = ["subset-5k", "subset-16k", "subset-50k"];
const sets = await Promise.all(NAMES.map(async (n) =>
  new Set((await readFile(path.join(DATASETS_DIR, `${n}.ids.txt`), "utf8")).split("\n").filter(Boolean))));
const gold = new Set((await loadQuestions()).flatMap((q) => q.expected_doc_ids));

let ok = true;
NAMES.forEach((name, i) => {
  const missingGold = [...gold].filter((id) => !sets[i]!.has(id)).length;
  console.log(`${name}: ${sets[i]!.size} ids, missing gold: ${missingGold}`);
  if (missingGold) ok = false;
  if (i > 0) {
    const notContained = [...sets[i - 1]!].filter((id) => !sets[i]!.has(id)).length;
    console.log(`  ${NAMES[i - 1]} ⊂ ${name}: ${notContained === 0 ? "yes" : `NO (${notContained} missing)`}`);
    if (notContained) ok = false;
  }
});
if (!ok) process.exit(1);
console.log("all subsets are cumulative and contain every gold document");
