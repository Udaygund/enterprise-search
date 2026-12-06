// Token counting with cl100k_base, the tokenizer OpenAI's text-embedding-3 models use.
import { getEncoding } from "js-tiktoken";

const enc = getEncoding("cl100k_base");

/** Text → token ids. Special-token text like "<|endoftext|>" is treated as
 *  ordinary text (the [] arguments) instead of throwing an error. */
export function encode(text: string): number[] {
  return enc.encode(text, [], []);
}

export function decode(tokens: number[]): string {
  return enc.decode(tokens);
}

export function countTokens(text: string): number {
  return encode(text).length;
}
