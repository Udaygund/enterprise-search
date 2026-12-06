// Cuts documents into chunks for embedding.
//
// Why chunk at all? An embedding is one "summary vector" for a whole text.
// A 2,000-token email about five topics gets a blurry vector that matches
// none of them well. Smaller chunks give sharper vectors, but too small and
// a chunk loses the context that makes it findable. Chunk size is therefore
// an experiment (256 / 512 / 1024 tokens), not a guess.
//
// How: the document is split into lines (Slack messages, email lines, Markdown
// paragraphs) and lines are packed into a chunk until the token budget is full.
// Cutting at line breaks keeps sentences and messages whole. A line that is
// longer than the budget on its own is cut by tokens.
//
// Overlap: the last few lines of a chunk are repeated at the start of the next
// one, so a fact sitting on a boundary is fully inside at least one chunk.
//
// Header: each chunk starts with "[source] title", so a chunk from the middle
// of a long document still says what it belongs to.
import type { Doc } from "../types.ts";
import { countTokens, decode, encode } from "../tokens.ts";

export type ChunkOptions = {
  maxTokens: number; // hard limit per chunk, header included
  overlapTokens: number; // up to this many tokens of whole lines are repeated
  titlePrefix: boolean;
};

export type Chunk = {
  chunkId: string; // `${docKey}:${index}`
  docId: string;
  index: number;
  text: string;
  tokens: number; // exact count of `text`
};

/** Some documents contain "<|endoftext|>"-style text, which tokenizers treat as
 *  a control signal. Adding spaces keeps it readable but makes it plain text. */
export function sanitizeForEmbedding(text: string): string {
  return text.replace(/<\|([a-z_]+)\|>/g, "<| $1 |>");
}

/** Some titles are huge (163 of 50K; mostly Slack, where a whole thread start
 *  was stored as the title). The header only needs the gist: first line, ≤150 chars. */
export const MAX_HEADER_TITLE_CHARS = 150;
export function headerTitle(title: string): string {
  const firstLine = title.split("\n").find((l) => l.trim())?.trim() ?? "";
  return firstLine.length > MAX_HEADER_TITLE_CHARS ? `${firstLine.slice(0, MAX_HEADER_TITLE_CHARS - 1)}…` : firstLine;
}

type Unit = { text: string; tokens: number };

/** Splits text into lines; lines over `budget` tokens are cut into token windows. */
function toUnits(content: string, budget: number): Unit[] {
  const units: Unit[] = [];
  for (const line of content.split("\n")) {
    const ids = encode(line);
    if (ids.length <= budget) {
      units.push({ text: line, tokens: ids.length });
      continue;
    }
    for (let i = 0; i < ids.length; i += budget) {
      const text = decode(ids.slice(i, i + budget));
      units.push({ text, tokens: countTokens(text) });
    }
  }
  return units;
}

/**
 * @param docKey unique key for this document row. Usually the doc_id, but the
 *   4 doc_ids shared by two documents need distinct keys (see corpus chunk stream).
 */
export function chunkDocument(doc: Pick<Doc, "doc_id" | "source_type" | "title" | "content">, opts: ChunkOptions, docKey: string): Chunk[] {
  const header = opts.titlePrefix ? sanitizeForEmbedding(`[${doc.source_type}] ${headerTitle(doc.title)}`) : "";
  const headerTokens = header ? countTokens(header + "\n") : 0;
  // Joining lines with "\n" can change the token count by a token or so at each
  // seam, so we pack against a small safety margin and verify exactly below.
  const budget = Math.max(16, opts.maxTokens - headerTokens - 8);
  const units = toUnits(sanitizeForEmbedding(doc.content), budget);

  const bodies: Unit[][] = [];
  let current: Unit[] = [];
  let currentTokens = 0;
  const lineCost = (u: Unit) => u.tokens + 1; // +1 for the "\n" between lines

  for (const unit of units) {
    if (current.length && currentTokens + lineCost(unit) > budget) {
      bodies.push(current);
      // Start the next chunk with whole trailing lines worth ≤ overlapTokens.
      const carry: Unit[] = [];
      let carryTokens = 0;
      for (let i = current.length - 1; i >= 0; i--) {
        const u = current[i]!;
        if (carryTokens + lineCost(u) > opts.overlapTokens) break;
        carry.unshift(u);
        carryTokens += lineCost(u);
      }
      // Never carry so much that the new line no longer fits.
      while (carry.length && carryTokens + lineCost(unit) > budget) carryTokens -= lineCost(carry.shift()!);
      current = carry;
      currentTokens = carryTokens;
    }
    current.push(unit);
    currentTokens += lineCost(unit);
  }
  if (current.length) bodies.push(current);

  const chunks: Chunk[] = [];
  for (const body of bodies) {
    const bodyText = body.map((u) => u.text).join("\n");
    if (!bodyText.trim()) continue; // skip chunks that are only blank lines
    const text = header ? `${header}\n${bodyText}` : bodyText;
    const tokens = countTokens(text);
    if (tokens > opts.maxTokens) throw new Error(`chunk of ${docKey} has ${tokens} > ${opts.maxTokens} tokens`);
    chunks.push({ chunkId: `${docKey}:${chunks.length}`, docId: doc.doc_id, index: chunks.length, text, tokens });
  }
  if (chunks.length === 0) {
    // Empty document (1 exists): still index its header so it is searchable by title.
    const text = header || " ";
    chunks.push({ chunkId: `${docKey}:0`, docId: doc.doc_id, index: 0, text, tokens: countTokens(text) });
  }
  return chunks;
}
