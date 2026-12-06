import { describe, expect, it } from "vitest";
import { countTokens } from "../tokens.ts";
import { chunkDocument, sanitizeForEmbedding } from "./chunker.ts";

const doc = (content: string, title = "Doc title") => ({ doc_id: "dsid_x", source_type: "slack", title, content });
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}: the quick brown fox jumps over the lazy dog number ${i}`).join("\n");

describe("chunkDocument", () => {
  const opts = { maxTokens: 96, overlapTokens: 32, titlePrefix: true }; // test lines are ~22 tokens each

  it("keeps a short document as one chunk, with the title header", () => {
    const chunks = chunkDocument(doc("hello world"), opts, "dsid_x");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toBe("[slack] Doc title\nhello world");
    expect(chunks[0]!.chunkId).toBe("dsid_x:0");
  });

  it("never exceeds maxTokens (exact count of the final text)", () => {
    for (const c of chunkDocument(doc(lines(80)), opts, "dsid_x")) {
      expect(c.tokens).toBe(countTokens(c.text));
      expect(c.tokens).toBeLessThanOrEqual(opts.maxTokens);
    }
  });

  it("covers every line of the document", () => {
    const content = lines(80);
    const chunks = chunkDocument(doc(content), opts, "dsid_x");
    const covered = new Set(chunks.flatMap((c) => c.text.split("\n")));
    for (const line of content.split("\n")) expect(covered.has(line)).toBe(true);
  });

  it("repeats the end of each chunk at the start of the next (overlap)", () => {
    const chunks = chunkDocument(doc(lines(80)), opts, "dsid_x");
    expect(chunks.length).toBeGreaterThan(2);
    for (let i = 1; i < chunks.length; i++) {
      const prevLast = chunks[i - 1]!.text.split("\n").at(-1)!;
      const nextBody = chunks[i]!.text.split("\n").slice(1); // skip the title header
      expect(nextBody).toContain(prevLast);
    }
  });

  it("has no overlap when overlapTokens is 0", () => {
    const chunks = chunkDocument(doc(lines(80)), { ...opts, overlapTokens: 0 }, "dsid_x");
    const bodies = chunks.map((c) => c.text.split("\n").slice(1));
    const all = bodies.flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it("splits a single very long line by tokens", () => {
    const longLine = "word ".repeat(500);
    const chunks = chunkDocument(doc(longLine), opts, "dsid_x");
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.tokens).toBeLessThanOrEqual(opts.maxTokens);
  });

  it("caps huge or multi-line titles in the header (real data has 3,682-char titles)", () => {
    const hugeTitle = "maya: Quick sync on rollout scenarios\n\noliver: +1 " + "x".repeat(4000);
    const chunks = chunkDocument(doc(lines(20), hugeTitle), opts, "dsid_x");
    for (const c of chunks) {
      expect(c.text.split("\n")[0]).toBe("[slack] maya: Quick sync on rollout scenarios");
      expect(c.tokens).toBeLessThanOrEqual(opts.maxTokens);
    }
    const long = chunkDocument(doc("body", "y".repeat(400)), opts, "dsid_x")[0]!.text.split("\n")[0]!;
    expect(long.length).toBeLessThanOrEqual("[slack] ".length + 150);
    expect(long.endsWith("…")).toBe(true);
  });

  it("works without a title header", () => {
    const chunks = chunkDocument(doc("hello world"), { ...opts, titlePrefix: false }, "dsid_x");
    expect(chunks[0]!.text).toBe("hello world");
  });

  it("is deterministic", () => {
    expect(chunkDocument(doc(lines(50)), opts, "k")).toEqual(chunkDocument(doc(lines(50)), opts, "k"));
  });
});

describe("sanitizeForEmbedding", () => {
  it("defuses special-token text but keeps it readable", () => {
    expect(sanitizeForEmbedding("a <|endoftext|> b")).toBe("a <| endoftext |> b");
    expect(sanitizeForEmbedding("normal text")).toBe("normal text");
  });
});
