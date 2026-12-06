// Prints what has been spent so far. Run: pnpm costs
import { budgetLimit, readLedger } from "../src/costs.ts";

const ledger = await readLedger();
const limit = await budgetLimit();
if (ledger.length) {
  console.table(ledger.map(({ at, job, model, tokens, usd, batch }) => ({ at: at.slice(0, 16), job, model, tokens, usd: +usd.toFixed(4), batch })));
}
const spent = ledger.reduce((a, e) => a + e.usd, 0);
console.log(`Spent $${spent.toFixed(2)} of $${limit.toFixed(2)} (${ledger.length} paid jobs)`);
