import { describe, expect, it } from "vitest";
import { packBatches, type EmbedItem, type PackLimits } from "./pack.ts";

const items = (n: number, tokens = 100): EmbedItem[] =>
  Array.from({ length: n }, (_, i) => ({ key: `k${i}`, text: `text number ${i}`, tokens }));

const small: PackLimits = {
  inputsPerRequest: 10, tokensPerRequest: 5000, inputsPerBatch: 25,
  requestsPerBatch: 100, bytesPerBatch: 1e9, tokensPerBatch: 1e9,
};

function checkLimits(batches: ReturnType<typeof packBatches>, l: PackLimits) {
  for (const b of batches) {
    expect(b.inputs).toBeLessThanOrEqual(l.inputsPerBatch);
    expect(b.tokens).toBeLessThanOrEqual(l.tokensPerBatch);
    expect(b.requests.length).toBeLessThanOrEqual(l.requestsPerBatch);
    expect(b.bytes).toBeLessThanOrEqual(l.bytesPerBatch);
    for (const r of b.requests) {
      expect(r.items.length).toBeLessThanOrEqual(l.inputsPerRequest);
      expect(r.tokens).toBeLessThanOrEqual(l.tokensPerRequest);
    }
  }
}

describe("packBatches", () => {
  it("keeps every item exactly once, in order", () => {
    const input = items(73);
    const out = packBatches(input, small).flatMap((b) => b.requests.flatMap((r) => r.items.map((i) => i.key)));
    expect(out).toEqual(input.map((i) => i.key));
  });

  it("respects the inputs-per-batch and inputs-per-request limits", () => {
    const batches = packBatches(items(73), small);
    checkLimits(batches, small);
    expect(batches).toHaveLength(3); // 25 + 25 + 23
  });

  it("respects the token limits (queue limit per batch, tokens per request)", () => {
    const l = { ...small, inputsPerBatch: 1e6, tokensPerBatch: 1000, tokensPerRequest: 300 };
    const batches = packBatches(items(50, 100), l);
    checkLimits(batches, l);
    expect(batches).toHaveLength(5); // 10 items of 100 tokens per batch
  });

  it("respects the file size limit", () => {
    const l = { ...small, inputsPerBatch: 1e6, bytesPerBatch: 2000 };
    const batches = packBatches(items(100), l);
    checkLimits(batches, l);
    expect(batches.length).toBeGreaterThan(1);
  });

  it("refuses inputs over the 8,192-token model limit", () => {
    expect(() => packBatches(items(1, 9000), small)).toThrow();
  });

  it("returns nothing for nothing", () => {
    expect(packBatches([], small)).toEqual([]);
  });
});
