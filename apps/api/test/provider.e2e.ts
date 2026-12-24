import { FakeProvider } from '@poguard/llm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseLlm } from '../src/llm/choose-provider.ts';
import { LIVE_TIMEOUT_MS, LiveProvider } from '../src/llm/live-provider.ts';
import { readSeedData } from '../src/seed/seed-data.ts';
import { GOOD_LINE, GOOD_TEXT, NO_FLAGS, TestApp, toExtraction } from './harness.ts';

const KEY = 'gsk_notARealKey123';
const { emails } = readSeedData();
const onProblem = vi.fn<(details: string) => void>();
const choose = (env: Record<string, string | undefined>) => chooseLlm(env, emails, onProblem);

/** Stands in for Groq. No test here can reach the network. */
const network = vi.fn<typeof fetch>();
beforeEach(() => {
  onProblem.mockReset();
  network.mockReset().mockRejectedValue(new Error('No network in tests'));
  vi.stubGlobal('fetch', network);
});
afterEach(() => vi.unstubAllGlobals());

describe('LLM_PROVIDER', () => {
  it.each([{}, { LLM_PROVIDER: '' }, { LLM_PROVIDER: 'fake' }, { GROQ_API_KEY: KEY }, { LLM_PROVIDER: 'fake', GROQ_API_KEY: KEY }])(
    'connects no live LLM for %o',
    (env) => {
      expect(choose(env).live).toBeNull();
    },
  );

  it('uses Groq only when asked by name, and calls nothing at the start', () => {
    const reader = choose({ LLM_PROVIDER: 'groq', GROQ_API_KEY: KEY }).live?.();
    expect(reader?.name).toBe('groq');
    expect(reader?.provider).toBeInstanceOf(LiveProvider);
    expect(network).not.toHaveBeenCalled();
  });

  it('keeps every example on its stored reply, even with Groq connected', () => {
    const llm = choose({ LLM_PROVIDER: 'groq', GROQ_API_KEY: KEY });
    expect(llm.stored).toMatchObject({ name: 'fake', provider: expect.any(FakeProvider) });
    for (const { text } of emails) expect(llm.hasStoredReply(text)).toBe(true);
    expect(llm.hasStoredReply(`${emails[0]!.text} `)).toBe(false);
  });

  it.each([undefined, '', '  '])('stops the start when Groq has no key: %o', (key) => {
    expect(() => choose({ LLM_PROVIDER: 'groq', GROQ_API_KEY: key })).toThrow(/GROQ_API_KEY is not set/);
  });

  it('stops the start on any other name, without repeating it', () => {
    // Somebody may paste the key into the wrong line.
    expect(() => choose({ LLM_PROVIDER: KEY })).toThrow(/^LLM_PROVIDER must be "fake" or "groq"\.$/);
  });
});

describe('the pipeline with Groq', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await TestApp.start();
  });
  afterAll(() => app.stop());

  /** The message as saved, read without HTTP because fetch is replaced here. */
  async function receive(poNumber: string, timeoutMs = LIVE_TIMEOUT_MS) {
    const provider = new LiveProvider({ apiKey: KEY, onProblem, timeoutMs });
    const id = await app.receive(poNumber, `${poNumber}: ${GOOD_TEXT}`, provider, 'groq');
    return app.db.supplierMessage.findUniqueOrThrow({ where: { id }, include: { extraction: true, decision: true } });
  }
  const reviewed = (problem: string, status = 'unavailable') => ({
    decision: { status: 'NEEDS_REVIEW' },
    extraction: { provider: 'groq', status, problem, safety: { llm: { status, problem } } },
  });
  const refuse = (status: number, message: string, headers = {}) =>
    network.mockImplementation(async () => Response.json({ error: { message } }, { status, headers }));

  it('decides from its replies, and logs that they came from Groq', async () => {
    const poNumber = await app.createPo();
    network.mockImplementation(async (_url, init) => {
      const { model, response_format: format } = JSON.parse(String(init?.body));
      const reply = format.json_schema.name === 'safety_check' ? NO_FLAGS : toExtraction(poNumber, { lines: [GOOD_LINE] });
      return Response.json({ model, choices: [{ message: { content: JSON.stringify(reply) } }] });
    });
    const saved = await receive(poNumber);
    expect(network).toHaveBeenCalledTimes(2);
    expect(saved).toMatchObject({ decision: { status: 'ACCEPTED' }, extraction: { provider: 'groq', status: 'ok' } });
    expect(JSON.stringify(saved)).not.toContain(KEY);
  });

  it('sends the order to review when Groq refuses, and saves neither the key nor the account name', async () => {
    refuse(401, `Invalid API key ${KEY} in organization org_secret`);
    const saved = await receive(await app.createPo());
    expect(saved).toMatchObject(reviewed('The live LLM could not be used'));
    expect(JSON.stringify(saved)).not.toMatch(/gsk_|org_secret/);
    // The server log has the details, still without the key.
    expect(onProblem).toHaveBeenCalledWith(expect.stringContaining('401'));
    expect(JSON.stringify(onProblem.mock.calls)).not.toContain(KEY);
  });

  it('says so when Groq is used up for the day', async () => {
    refuse(429, 'Rate limit reached on requests per day (RPD)', { 'retry-after': '900' });
    expect(await receive(await app.createPo())).toMatchObject(reviewed('The live LLM allowance for today is used up', 'daily_limit'));
  });

  it('gives up at once when Groq asks for a longer wait than the visitor has', async () => {
    refuse(429, 'Rate limit reached on tokens per minute (TPM)', { 'retry-after': '45' });
    const startedAt = Date.now();
    expect(await receive(await app.createPo())).toMatchObject(reviewed('The live LLM is at its limit for this minute'));
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(network).toHaveBeenCalledTimes(2);
  });

  it('stops at the deadline when Groq never answers', async () => {
    network.mockImplementation(
      (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    );
    const startedAt = Date.now();
    expect(await receive(await app.createPo(), 300)).toMatchObject(reviewed('The live LLM did not answer in time'));
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('stops at the deadline when an answer starts but never ends', async () => {
    network.mockImplementation(async (_url, init) => {
      const body = new ReadableStream({ start: (stream) => init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason)) });
      return new Response(body, { status: 200 });
    });
    expect(await receive(await app.createPo(), 300)).toMatchObject(reviewed('The live LLM did not answer in time'));
  });
});
