// Packs texts into batch files that respect every OpenAI limit (see limits.ts).
// Pure logic (no API calls), so it is unit-tested.
//
// It is incremental: items are added one at a time and each batch is handed to
// `onBatch` as soon as it is full, so the full corpus (≈1.4M chunks) never has
// to sit in memory at once.
import { LIMITS, REQUEST_TARGET } from "./limits.ts";

export type EmbedItem = { key: string; text: string; tokens: number };
export type PackedRequest = { items: EmbedItem[]; tokens: number; bytes: number };
export type PackedBatch = { requests: PackedRequest[]; inputs: number; tokens: number; bytes: number };

export type PackLimits = {
  inputsPerRequest: number;
  tokensPerRequest: number;
  inputsPerBatch: number;
  requestsPerBatch: number;
  bytesPerBatch: number;
  tokensPerBatch: number; // ≤ the queue limit, or the batch could never be submitted
};

export function defaultPackLimits(queueTokenLimit: number = LIMITS.defaultQueueTokenLimit): PackLimits {
  return {
    inputsPerRequest: Math.min(REQUEST_TARGET.inputs, LIMITS.maxInputsPerRequest),
    tokensPerRequest: Math.min(REQUEST_TARGET.tokens, LIMITS.maxTokensPerRequest),
    inputsPerBatch: LIMITS.maxInputsPerBatch,
    requestsPerBatch: LIMITS.maxRequestsPerBatch,
    bytesPerBatch: LIMITS.maxBatchFileBytes,
    tokensPerBatch: queueTokenLimit,
  };
}

/** Rough size of one JSONL request line: the texts as JSON plus ~300 bytes of envelope. */
const LINE_OVERHEAD = 300;
const jsonBytes = (text: string) => Buffer.byteLength(JSON.stringify(text)) + 1;

export class BatchPacker {
  private batch: PackedBatch = { requests: [], inputs: 0, tokens: 0, bytes: 0 };
  private req: PackedRequest = { items: [], tokens: 0, bytes: LINE_OVERHEAD };

  constructor(private limits: PackLimits, private onBatch: (batch: PackedBatch) => void) {}

  add(item: EmbedItem): void {
    const { limits } = this;
    if (item.tokens > LIMITS.maxTokensPerInput) throw new Error(`input ${item.key} has ${item.tokens} tokens`);
    const b = jsonBytes(item.text);
    // 1. Would it break a request-level limit? Then start a new request.
    //    (Done first, because a new request adds its own envelope bytes.)
    if (this.req.items.length + 1 > limits.inputsPerRequest || this.req.tokens + item.tokens > limits.tokensPerRequest) {
      this.closeRequest();
      if (this.batch.requests.length + 1 > limits.requestsPerBatch) this.closeBatch();
    }
    // 2. Would it break a batch-level limit (counting the open request)? Then start a new batch.
    const { batch, req } = this;
    const batchFull =
      batch.inputs + req.items.length + 1 > limits.inputsPerBatch ||
      batch.tokens + req.tokens + item.tokens > limits.tokensPerBatch ||
      batch.bytes + req.bytes + b > limits.bytesPerBatch;
    if (batchFull) this.closeBatch();
    this.req.items.push(item);
    this.req.tokens += item.tokens;
    this.req.bytes += b;
  }

  /** Hands over the last, partly filled batch. Call once at the end. */
  finish(): void {
    this.closeBatch();
  }

  private closeRequest(): void {
    if (!this.req.items.length) return;
    this.batch.requests.push(this.req);
    this.batch.inputs += this.req.items.length;
    this.batch.tokens += this.req.tokens;
    this.batch.bytes += this.req.bytes;
    this.req = { items: [], tokens: 0, bytes: LINE_OVERHEAD };
  }

  private closeBatch(): void {
    this.closeRequest();
    if (this.batch.requests.length) this.onBatch(this.batch);
    this.batch = { requests: [], inputs: 0, tokens: 0, bytes: 0 };
  }
}

/** Convenience wrapper: pack a whole array at once. */
export function packBatches(items: EmbedItem[], limits: PackLimits): PackedBatch[] {
  const out: PackedBatch[] = [];
  const packer = new BatchPacker(limits, (b) => out.push(b));
  for (const item of items) packer.add(item);
  packer.finish();
  return out;
}
