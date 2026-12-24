import type { LlmProvider } from '@poguard/llm';
import type { SeedEmail } from '../seed/seed-data.ts';
import { liveError, LiveProvider } from './live-provider.ts';
import { sampleProvider } from './sample-provider.ts';

/** Reads one email. */
export interface Reader {
  /** Saved with every reading, so stored replies are never mistaken for a live LLM's. */
  readonly name: 'fake' | 'groq';
  readonly provider: LlmProvider;
}

export interface Llm {
  readonly stored: Reader;
  /** The examples always use their stored replies, so they work whatever happens to the live LLM. */
  readonly hasStoredReply: (text: string) => boolean;
  /** A new reader for one live try. Null when no live LLM is connected. */
  readonly live: (() => Reader) | null;
}

/** For a live try that may not be sent, because the demo's own daily cap is reached. */
export const DAILY_CAP_READER: Reader = {
  name: 'groq',
  provider: { complete: () => Promise.reject(liveError('daily_limit')) },
};

/** Groq must be asked for by name. A key alone is not enough, and a typing mistake stops the start. */
export function chooseLlm(
  env: Readonly<Record<string, string | undefined>>,
  emails: readonly SeedEmail[],
  onProblem: (details: string) => void,
): Llm {
  const examples = new Set(emails.map(({ text }) => text));
  const stored: Reader = { name: 'fake', provider: sampleProvider(emails) };
  const hasStoredReply = (text: string) => examples.has(text);

  const name = env['LLM_PROVIDER'] || 'fake';
  if (name === 'fake') return { stored, hasStoredReply, live: null };
  if (name !== 'groq') throw new Error('LLM_PROVIDER must be "fake" or "groq".');
  const apiKey = env['GROQ_API_KEY'] ?? '';
  if (apiKey.trim() === '') throw new Error('LLM_PROVIDER is "groq", but GROQ_API_KEY is not set.');
  // No CachingProvider: it keeps replies on disk, where the 24-hour cleanup cannot reach them.
  return { stored, hasStoredReply, live: () => ({ name, provider: new LiveProvider({ apiKey, onProblem }) }) };
}
