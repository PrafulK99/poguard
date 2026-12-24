import { GroqProvider, LlmDailyLimitError, LlmUnavailableError, type LlmProvider, type LlmReply, type LlmRequest } from '@poguard/llm';
import type { LiveProblem } from '../contract.ts';

/** One visitor never waits longer than this for Groq, whatever goes wrong. */
export const LIVE_TIMEOUT_MS = 20_000;

/** Saved in the log and matched by `liveProblemIn`. Groq's own words can name the account, so they are never saved. */
const PROBLEMS: Readonly<Record<LiveProblem, string>> = {
  not_connected: 'No live LLM is connected',
  daily_limit: 'The live LLM allowance for today is used up',
  busy: 'The live LLM is at its limit for this minute',
  timeout: 'The live LLM did not answer in time',
  unavailable: 'The live LLM could not be used',
};

export const liveError = (problem: LiveProblem): LlmUnavailableError =>
  problem === 'daily_limit' ? new LlmDailyLimitError(PROBLEMS[problem]) : new LlmUnavailableError(PROBLEMS[problem]);

/** The first saved problem that came from the live LLM, or null. */
export function liveProblemIn(saved: readonly (string | null)[]): LiveProblem | null {
  const codes = Object.keys(PROBLEMS) as LiveProblem[];
  return saved.flatMap((text) => codes.filter((code) => PROBLEMS[code] === text))[0] ?? null;
}

export interface LiveOptions {
  readonly apiKey: string;
  /** Groq's own words, for the server log only. */
  readonly onProblem: (details: string) => void;
  readonly timeoutMs?: number;
}

/**
 * Groq for one try. The Groq client in packages/llm was written for eval runs: it queues requests and can
 * wait for minutes. Its request must stay as it was tested, so the limits are set from outside. Every
 * request gets its own client, so visitors never queue behind each other, and all of them stop at one deadline.
 */
export class LiveProvider implements LlmProvider {
  readonly #options: LiveOptions;
  readonly #deadline: number;
  readonly #signal: AbortSignal;

  constructor(options: LiveOptions) {
    const timeoutMs = options.timeoutMs ?? LIVE_TIMEOUT_MS;
    this.#options = options;
    this.#deadline = Date.now() + timeoutMs;
    this.#signal = AbortSignal.timeout(timeoutMs);
  }

  async complete(request: LlmRequest): Promise<LlmReply> {
    let lastStatus = 0;
    const groq = new GroqProvider({
      apiKey: this.#options.apiKey,
      fetch: async (url, init) => {
        lastStatus = 0;
        const response = await fetch(url, { ...init, signal: this.#signal });
        lastStatus = response.status;
        return response;
      },
      // A wait that would pass the deadline cannot help, so give up now.
      sleep: (ms) => {
        if (Date.now() + ms >= this.#deadline) throw new LlmUnavailableError(`No time left to wait ${ms} ms and try again`);
        return new Promise((resolve) => setTimeout(resolve, ms));
      },
    });
    try {
      return await groq.complete(request);
    } catch (error) {
      if (!(error instanceof LlmUnavailableError)) throw error;
      const problem =
        error instanceof LlmDailyLimitError
          ? 'daily_limit'
          : this.#signal.aborted
            ? 'timeout'
            : lastStatus === 429
              ? 'busy'
              : 'unavailable';
      this.#options.onProblem(`${request.schemaName}: ${problem}. Last answer: ${lastStatus || 'none'}. ${error.message}`);
      throw liveError(problem);
    }
  }
}
