// Token counting with cl100k_base, the tokenizer OpenAI's text-embedding-3 models use.
import { getEncoding } from "js-tiktoken";

const enc = getEncoding("cl100k_base");

/** Counts tokens. A few documents contain text like "<|endoftext|>"; we count it
 *  as ordinary text (the [] arguments) instead of throwing an error. */
export function countTokens(text: string): number {
  return enc.encode(text, [], []).length;
}
