import { FakeProvider, GroqProvider } from '@poguard/llm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseLlm } from '../src/llm/choose-provider.ts';
import { GOOD_LINE, GOOD_TEXT, NO_FLAGS, TestApp, toExtraction } from './harness.ts';

const KEY = 'gsk_notARealKey123';
const fake = new FakeProvider(() => ({}));
const choose = (env: Record<string, string | undefined>) => chooseLlm(env, () => fake);

/** Stands in for Groq. No test here can reach the network. */
const network = vi.fn<typeof fetch>();
beforeEach(() => {
  network.mockReset().mockRejectedValue(new Error('No network in tests'));
  vi.stubGlobal('fetch', network);
});
afterEach(() => vi.unstubAllGlobals());

describe('LLM_PROVIDER', () => {
  it.each([{}, { LLM_PROVIDER: '' }, { LLM_PROVIDER: 'fake' }, { GROQ_API_KEY: KEY }, { LLM_PROVIDER: 'fake', GROQ_API_KEY: KEY }])(
    'uses stored replies for %o',
    (env) => {
      expect(choose(env)).toEqual({ name: 'fake', provider: fake });
    },
  );

  it('uses Groq only when asked by name, and calls nothing at the start', () => {
    const llm = choose({ LLM_PROVIDER: 'groq', GROQ_API_KEY: KEY });
    expect(llm.name).toBe('groq');
    expect(llm.provider).toBeInstanceOf(GroqProvider);
    expect(network).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '  '])('stops the start when Groq has no key: %o', (key) => {
    expect(() => choose({ LLM_PROVIDER: 'groq', GROQ_API_KEY: key })).toThrow(/GROQ_API_KEY is not set/);
  });

  it('stops the start on any other name, without repeating it', () => {
    // Somebody may paste the key into the wrong line.
    expect(() => choose({ LLM_PROVIDER: KEY })).toThrow(/^LLM_PROVIDER must be "fake" or "groq"\.$/);
  });
});

describe('the pipeline with the Groq provider', () => {
  let app: TestApp;
  beforeAll(async () => {
    app = await TestApp.start();
  });
  afterAll(() => app.stop());

  /** The message as saved, read without HTTP because fetch is replaced here. */
  async function receive(poNumber: string) {
    const { name, provider } = choose({ LLM_PROVIDER: 'groq', GROQ_API_KEY: KEY });
    const id = await app.receive(poNumber, `${poNumber}: ${GOOD_TEXT}`, provider, name);
    return app.db.supplierMessage.findUniqueOrThrow({ where: { id }, include: { extraction: true, decision: true } });
  }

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

  it('sends the order to review when Groq refuses, and never saves the key', async () => {
    network.mockImplementation(async () => Response.json({ error: { message: `Invalid API key ${KEY}` } }, { status: 401 }));
    const saved = await receive(await app.createPo());
    expect(saved).toMatchObject({ decision: { status: 'NEEDS_REVIEW' }, extraction: { provider: 'groq', status: 'unavailable' } });
    expect(JSON.stringify(saved)).not.toContain(KEY);
  });
});
