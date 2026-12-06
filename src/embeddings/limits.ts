// OpenAI limits that the batch planner must respect (checked 2026-12-07).
// Sources: Batch guide https://developers.openai.com/api/docs/guides/batch
//          Embeddings API reference; text-embedding-3-small model page.
export const LIMITS = {
  /** "/v1/embeddings batches are restricted to a maximum of 50,000 embedding inputs across all requests in the batch" */
  maxInputsPerBatch: 50_000,
  /** "A single batch may include up to 50,000 requests" */
  maxRequestsPerBatch: 50_000,
  /** Batch input file size limit is 200 MB; we keep a 10 MB safety margin. */
  maxBatchFileBytes: 190 * 1024 * 1024,
  /** One embeddings request: at most 2,048 inputs and 300,000 tokens summed over inputs. */
  maxInputsPerRequest: 2048,
  maxTokensPerRequest: 300_000,
  /** One input: at most 8,192 tokens (our chunks are ≤ 1,024). */
  maxTokensPerInput: 8192,
  /** Queued ("enqueued") tokens per model for batch jobs. Default is the lowest
   *  paid tier (20M for text-embedding-3-small). Check yours under
   *  Settings → Organization → Limits and pass --queue-limit if it is higher. */
  defaultQueueTokenLimit: 20_000_000,
} as const;

/** Our own request size: far below the limits, so one bad request loses little. */
export const REQUEST_TARGET = { inputs: 1000, tokens: 250_000 } as const;
