import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Point the cache at a throwaway folder before the module reads its config.
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "emb-cache-test-"));
const { EmbeddingCache, cacheKey, shorten } = await import("./cache.ts");

describe("EmbeddingCache", () => {
  it("stores and returns vectors exactly", () => {
    const cache = new EmbeddingCache("test-model");
    const vec = new Float32Array([0.1, -0.2, 0.3]);
    cache.putMany([{ key: cacheKey("test-model", "hello"), vec }]);
    expect(cache.has("hello")).toBe(true);
    expect(cache.has("other")).toBe(false);
    expect([...cache.get("hello")!]).toEqual([...vec]);
    expect(cache.count()).toBe(1);
    cache.close();
  });

  it("keys depend on the model", () => {
    expect(cacheKey("a", "x")).not.toBe(cacheKey("b", "x"));
  });
});

describe("shorten", () => {
  it("truncates and re-normalizes to length 1", () => {
    const short = shorten(new Float32Array([3, 4, 12]), 2);
    expect([...short].map((x) => +x.toFixed(4))).toEqual([0.6, 0.8]);
  });
  it("leaves vectors that are already short enough alone", () => {
    const v = new Float32Array([1, 0]);
    expect(shorten(v, 1536)).toBe(v);
  });
});
