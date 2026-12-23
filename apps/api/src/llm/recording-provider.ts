import type { LlmProvider, LlmReply, LlmRequest } from '@poguard/llm';

export interface LlmCall {
  readonly schemaName: string;
  readonly model: string;
  readonly reply: string | null;
  readonly error: string | null;
  readonly latencyMs: number;
}

/** Keeps every raw reply for the decision log. The prompt is stored as a version, not as text. */
export class RecordingProvider implements LlmProvider {
  readonly calls: LlmCall[] = [];
  readonly #inner: LlmProvider;

  constructor(inner: LlmProvider) {
    this.#inner = inner;
  }

  async complete(request: LlmRequest): Promise<LlmReply> {
    const startedAt = performance.now();
    const record = (model: string, reply: string | null, error: string | null) =>
      this.calls.push({
        schemaName: request.schemaName,
        model,
        reply,
        error,
        latencyMs: Math.round(performance.now() - startedAt),
      });
    try {
      const reply = await this.#inner.complete(request);
      record(reply.model, reply.text, null);
      return reply;
    } catch (error) {
      record(request.model, null, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
}
