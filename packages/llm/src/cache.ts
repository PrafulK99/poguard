import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { LlmProvider, LlmReply, LlmRequest } from './provider.ts';

const entrySchema = z.object({ text: z.string(), model: z.string() });

/**
 * Keeps each reply on disk, so a run can stop at a rate limit and carry on later.
 * Changing the model, prompt, schema or email gives a new key. Errors are not kept.
 * Files hold the reply only, but a reply quotes the email, so keep the folder private.
 */
export class CachingProvider implements LlmProvider {
  hits = 0;
  misses = 0;
  readonly #inner: LlmProvider;
  readonly #folder: string;

  constructor(inner: LlmProvider, folder: string) {
    this.#inner = inner;
    this.#folder = folder;
  }

  async complete(request: LlmRequest): Promise<LlmReply> {
    const file = join(this.#folder, `${hashRequest(request)}.json`);
    const saved = readEntry(file);
    if (saved) {
      this.hits += 1;
      return saved;
    }
    const { text, model } = await this.#inner.complete(request);
    this.misses += 1;
    mkdirSync(this.#folder, { recursive: true });
    // Written in two steps so that an interrupted run cannot leave half a file.
    writeFileSync(`${file}.tmp`, JSON.stringify({ text, model }));
    renameSync(`${file}.tmp`, file);
    return { text, model };
  }
}

function hashRequest(request: LlmRequest): string {
  const { model, system, user, schemaName, jsonSchema, maxOutputTokens } = request;
  return createHash('sha256')
    .update(JSON.stringify([model, system, user, schemaName, jsonSchema, maxOutputTokens]))
    .digest('hex');
}

function readEntry(file: string): LlmReply | undefined {
  try {
    return entrySchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return undefined;
  }
}
