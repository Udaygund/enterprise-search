// PAID (submit) / free (collect, status) Batch API commands.
//
//   pnpm embed:submit  --plan subset-5k__c512__text-embedding-3-small            (dry run: shows cost)
//   pnpm embed:submit  --plan subset-5k__c512__text-embedding-3-small --approve  (spends money)
//   pnpm embed:collect --plan subset-5k__c512__text-embedding-3-small            (downloads results)
//
// Batches finish within 24h (usually much sooner). Run collect again until all are collected.
import { parseArgs } from "node:util";
import { collectBatches, submitBatches } from "../src/embeddings/batch.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    plan: { type: "string" },
    approve: { type: "boolean", default: false },
    "approve-over-budget": { type: "boolean", default: false },
    "max-batches": { type: "string" },
  },
});
const command = positionals[0];
if (!values.plan) throw new Error("--plan <planId> is required (see data/batches/)");

if (command === "submit") {
  await submitBatches(values.plan, {
    approve: values.approve,
    approveOverBudget: values["approve-over-budget"],
    maxBatches: values["max-batches"] ? Number(values["max-batches"]) : undefined,
  });
} else if (command === "collect") {
  await collectBatches(values.plan);
} else {
  throw new Error("command must be submit or collect");
}
