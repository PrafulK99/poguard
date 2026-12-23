import { GroqProvider, type LlmProvider } from '@poguard/llm';

export interface Llm {
  /** Saved with every reading, so stored replies are never mistaken for a live LLM's. */
  readonly name: 'fake' | 'groq';
  readonly provider: LlmProvider;
}

/** Groq must be asked for by name. A key alone is not enough, and a typing mistake stops the start. */
export function chooseLlm(env: Readonly<Record<string, string | undefined>>, fake: () => LlmProvider): Llm {
  const name = env['LLM_PROVIDER'] || 'fake';
  if (name === 'fake') return { name, provider: fake() };
  if (name !== 'groq') throw new Error('LLM_PROVIDER must be "fake" or "groq".');
  const apiKey = env['GROQ_API_KEY'] ?? '';
  if (apiKey.trim() === '') throw new Error('LLM_PROVIDER is "groq", but GROQ_API_KEY is not set.');
  // No CachingProvider: it keeps replies on disk, where the 24-hour cleanup cannot reach them.
  return { name, provider: new GroqProvider({ apiKey }) };
}
