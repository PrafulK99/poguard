export interface LlmRequest {
  readonly model: string;
  readonly system: string;
  readonly user: string;
  readonly schemaName: string;
  readonly jsonSchema: object;
  readonly maxOutputTokens: number;
}

export interface LlmReply {
  readonly text: string;
  readonly model: string;
}

/** The only way the app talks to an LLM. It has no tools and returns text. */
export interface LlmProvider {
  complete(request: LlmRequest): Promise<LlmReply>;
}

/** The LLM could not answer. The app then sets NEEDS_REVIEW. */
export class LlmUnavailableError extends Error {
  override readonly name: string = 'LlmUnavailableError';
}

/** The daily quota is used up, so waiting a minute will not help. */
export class LlmDailyLimitError extends LlmUnavailableError {
  override readonly name = 'LlmDailyLimitError';
}

/** Why there is no usable LLM answer. Every case means NEEDS_REVIEW, never ACCEPT. */
export interface LlmFailure {
  readonly status: 'invalid' | 'unavailable' | 'daily_limit';
  readonly problem: string;
}

/** Turns a provider error into a status. Any other error is a bug and is thrown again. */
export function toFailure(error: unknown): LlmFailure {
  if (error instanceof LlmDailyLimitError) return { status: 'daily_limit', problem: error.message };
  if (error instanceof LlmUnavailableError) return { status: 'unavailable', problem: error.message };
  throw error;
}
