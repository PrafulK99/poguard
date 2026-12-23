import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CachingProvider, GroqProvider } from '@poguard/llm';

/** Held-out replies quote the held-out emails, so they get their own private folder. */
export type CacheName = 'dev' | 'heldout' | 'set-a';

export const resultsFolder = new URL('../results/', import.meta.url);

/** The key comes from .env, which git ignores. It is never printed or saved. */
export function createLiveProvider(cacheName: CacheName): CachingProvider {
  const apiKey = process.env['GROQ_API_KEY'];
  if (!apiKey) throw new Error('GROQ_API_KEY is missing. Add it to .env in the project folder.');
  const folder = fileURLToPath(new URL(`../.cache/${cacheName}/`, import.meta.url));
  return new CachingProvider(new GroqProvider({ apiKey }), folder);
}

export function saveJson(url: URL, value: unknown): void {
  mkdirSync(new URL('.', url), { recursive: true });
  writeFileSync(url, `${JSON.stringify(value, null, 2)}\n`);
}

/** Stops without saving a half-finished result. Finished replies are already in the cache. */
export function stopAtDailyLimit(done: number, total: number): never {
  console.error(
    `\nStopped after ${done} of ${total}: the daily Groq limit is used up. No result was saved.` +
      '\nRun the same command again tomorrow. It will carry on from the cache.',
  );
  process.exit(2);
}
