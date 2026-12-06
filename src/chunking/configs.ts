// Named chunking settings, so experiments refer to "c512" rather than
// repeating numbers. Overlap is 12.5% of the chunk size in each case.
import type { ChunkOptions } from "./chunker.ts";

export const CHUNK_CONFIGS = {
  c256: { maxTokens: 256, overlapTokens: 32, titlePrefix: true },
  c512: { maxTokens: 512, overlapTokens: 64, titlePrefix: true }, // the Onyx study used chunks of up to 512 tokens
  c1024: { maxTokens: 1024, overlapTokens: 128, titlePrefix: true },
} as const satisfies Record<string, ChunkOptions>;

export type ChunkConfigName = keyof typeof CHUNK_CONFIGS;

export function chunkConfig(name: string): ChunkOptions {
  const cfg = (CHUNK_CONFIGS as Record<string, ChunkOptions>)[name];
  if (!cfg) throw new Error(`Unknown chunk config "${name}". Known: ${Object.keys(CHUNK_CONFIGS).join(", ")}`);
  return cfg;
}
