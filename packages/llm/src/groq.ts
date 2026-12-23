import { z } from 'zod';
import {
  LlmDailyLimitError,
  LlmUnavailableError,
  type LlmProvider,
  type LlmReply,
  type LlmRequest,
} from './provider.ts';

const URL = 'https://api.groq.com/openai/v1/chat/completions';

/** Free tier: 10 requests a minute for each model. */
const MIN_GAP_MS = 6_500;
/** A longer wait than this means the daily limit, not the one-minute limit. */
const MAX_WAIT_MS = 120_000;
const MAX_TRIES = 5;
const TIMEOUT_MS = 90_000;

const replySchema = z.object({
  model: z.string(),
  choices: z
    .array(z.object({ message: z.object({ content: z.string().nullable() }) }))
    .min(1),
});

export interface GroqOptions {
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

interface Pace {
  queue: Promise<unknown>;
  nextAt: number;
}

export class GroqProvider implements LlmProvider {
  /** Private at run time too, so logging or serialising this object cannot show it. */
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;
  /** Groq counts limits separately for each model. */
  readonly #paces = new Map<string, Pace>();

  constructor(options: GroqOptions) {
    if (options.apiKey.trim() === '') throw new Error('The Groq API key is empty.');
    this.#apiKey = options.apiKey.trim();
    this.#fetch = options.fetch ?? fetch;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#now = options.now ?? Date.now;
  }

  /** One request at a time for each model, spaced to stay inside the free tier. */
  complete(request: LlmRequest): Promise<LlmReply> {
    const pace = this.#paces.get(request.model) ?? { queue: Promise.resolve(), nextAt: 0 };
    this.#paces.set(request.model, pace);
    const result = pace.queue.then(() => this.#send(request, pace));
    pace.queue = result.catch(() => undefined);
    return result;
  }

  async #send(request: LlmRequest, pace: Pace): Promise<LlmReply> {
    let problem = '';
    for (let tries = 1; tries <= MAX_TRIES; tries += 1) {
      await this.#waitUntil(pace.nextAt);
      let response: Response;
      try {
        pace.nextAt = this.#now() + MIN_GAP_MS;
        response = await this.#post(request);
      } catch (error) {
        problem = `network error (${error instanceof Error ? error.name : 'unknown'})`;
        pace.nextAt = this.#now() + 2_000 * 2 ** tries;
        continue;
      }

      if (response.ok) {
        this.#slowDownIfNeeded(request, response, pace);
        return readReply(await response.json().catch(() => undefined));
      }

      const message = this.#redact(await readError(response));
      problem = `Groq answered ${response.status}: ${message}`;
      if (response.status === 429) {
        const waitMs = Number(response.headers.get('retry-after') ?? 30) * 1_000;
        if (!(waitMs <= MAX_WAIT_MS) || /per day|\b[RT]PD\b/i.test(message)) {
          throw new LlmDailyLimitError(problem);
        }
        pace.nextAt = this.#now() + waitMs + 500;
      } else if (response.status >= 500) {
        pace.nextAt = this.#now() + 2_000 * 2 ** tries;
      } else {
        throw new LlmUnavailableError(problem);
      }
    }
    throw new LlmUnavailableError(`Gave up after ${MAX_TRIES} tries. Last problem: ${problem}`);
  }

  #post(request: LlmRequest): Promise<Response> {
    return this.#fetch(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.#apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        model: request.model,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        temperature: 0,
        seed: 1,
        reasoning_effort: 'medium',
        include_reasoning: false,
        max_completion_tokens: request.maxOutputTokens,
        response_format: {
          type: 'json_schema',
          json_schema: { name: request.schemaName, strict: true, schema: request.jsonSchema },
        },
      }),
    });
  }

  /** Waits for the token allowance to refill when the next request might not fit. */
  #slowDownIfNeeded(request: LlmRequest, response: Response, pace: Pace): void {
    const remaining = Number(response.headers.get('x-ratelimit-remaining-tokens') ?? Infinity);
    const resetMs = parseDuration(response.headers.get('x-ratelimit-reset-tokens') ?? '');
    const roughlyNeeded = (request.system.length + request.user.length) / 4 + 1_500;
    if (remaining < roughlyNeeded) {
      pace.nextAt = Math.max(pace.nextAt, this.#now() + Math.min(resetMs, 60_000));
    }
  }

  async #waitUntil(time: number): Promise<void> {
    const waitMs = time - this.#now();
    if (waitMs > 0) await this.#sleep(waitMs);
  }

  #redact(text: string): string {
    return text.replaceAll(this.#apiKey, '[key removed]').replace(/gsk_\w+/g, '[key removed]');
  }
}

function readReply(body: unknown): LlmReply {
  const parsed = replySchema.safeParse(body);
  if (!parsed.success) throw new LlmUnavailableError('Groq sent a reply in an unknown format.');
  // Empty text is not valid JSON, so the caller treats it as an invalid answer and retries once.
  return { model: parsed.data.model, text: parsed.data.choices[0]?.message.content ?? '' };
}

/** Only Groq's own message is kept. It never includes request headers. */
async function readError(response: Response): Promise<string> {
  const parsed = z
    .object({ error: z.object({ message: z.string() }) })
    .safeParse(await response.json().catch(() => undefined));
  return parsed.success ? parsed.data.error.message.slice(0, 300) : 'no details';
}

/** Reads durations such as "7.66s", "2m59.5s" or "120ms". */
export function parseDuration(text: string): number {
  const units: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000 };
  return [...text.matchAll(/([\d.]+)(ms|s|m|h)/g)].reduce(
    (total, [, amount, unit]) => total + Number(amount) * (units[unit ?? ''] ?? 0),
    0,
  );
}
