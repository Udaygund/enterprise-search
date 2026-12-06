import { describe, expect, it } from "vitest";
import { goldRanks, hitAtK, percentile, rankedDocIds, recallAtK, reciprocalRank } from "./metrics.ts";

describe("rankedDocIds", () => {
  it("keeps each doc once, at its best chunk's position", () => {
    const hits = [{ docId: "a", score: 3 }, { docId: "b", score: 2 }, { docId: "a", score: 1 }, { docId: "c", score: 0 }];
    expect(rankedDocIds(hits)).toEqual(["a", "b", "c"]);
  });
});

describe("recallAtK", () => {
  const ranked = ["x", "a", "y", "b"];
  it("counts the fraction of expected docs in the top k", () => {
    expect(recallAtK(ranked, ["a", "b"], 2)).toBe(0.5);
    expect(recallAtK(ranked, ["a", "b"], 4)).toBe(1);
    expect(recallAtK(ranked, ["z"], 4)).toBe(0);
  });
});

describe("hitAtK", () => {
  it("is 1 when any expected doc is in the top k", () => {
    expect(hitAtK(["x", "a"], ["a", "b"], 1)).toBe(0);
    expect(hitAtK(["x", "a"], ["a", "b"], 2)).toBe(1);
  });
});

describe("reciprocalRank", () => {
  it("uses the first expected doc found", () => {
    expect(reciprocalRank(["a"], ["a"])).toBe(1);
    expect(reciprocalRank(["x", "y", "b", "a"], ["a", "b"])).toBeCloseTo(1 / 3);
    expect(reciprocalRank(["x"], ["a"])).toBe(0);
  });
});

describe("goldRanks", () => {
  it("gives 1-based ranks and null for missing docs", () => {
    expect(goldRanks(["x", "a"], ["a", "b"])).toEqual({ a: 2, b: null });
  });
});

describe("percentile", () => {
  it("uses nearest rank", () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(percentile(xs, 0.5)).toBe(50);
    expect(percentile(xs, 0.95)).toBe(95);
    expect(percentile(xs, 0.99)).toBe(99);
    expect(percentile([7], 0.99)).toBe(7);
  });
});
