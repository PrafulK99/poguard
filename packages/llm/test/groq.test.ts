import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CachingProvider,
  FakeProvider,
  GroqProvider,
  LlmDailyLimitError,
  LlmUnavailableError,
  type LlmRequest,
} from '../src/index.ts';
import { parseDuration } from '../src/groq.ts';

const KEY = 'gsk_testonly1234567890';
const request: LlmRequest = {
  model: 'model-a',
  system: 'Read this.',
  user: '{"email":"hello"}',
  schemaName: 'test',
  jsonSchema: { type: 'object' },
  maxOutputTokens: 100,
};

const ok = (headers: Record<string, string> = {}) =>
  Response.json({ model: 'model-a', choices: [{ message: { content: '{"a":1}' } }] }, { headers });
const fail = (status: number, message = 'nope', headers: Record<string, string> = {}) =>
  Response.json({ error: { message } }, { status, headers });

/** A provider with a pretend clock: sleeping only moves the time forward. */
function setUp(answers: (() => Response | Error)[]) {
  let time = 0;
  const sentAt: number[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const provider = new GroqProvider({
    apiKey: KEY,
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    fetch: async (url, init) => {
      sentAt.push(time);
      calls.push({ url: String(url), init: init ?? {} });
      const answer = answers[calls.length - 1]?.() ?? ok();
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { provider, sentAt, calls };
}

const errorFrom = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error as Error,
  );

describe('GroqProvider', () => {
  it('asks for strict JSON with no tools', async () => {
    const { provider, calls } = setUp([ok]);
    expect(await provider.complete(request)).toEqual({ text: '{"a":1}', model: 'model-a' });
    const body = JSON.parse(String(calls[0]?.init.body));
    expect(body.response_format.json_schema).toMatchObject({ strict: true, schema: request.jsonSchema });
    expect(body.temperature).toBe(0);
    expect(body).not.toHaveProperty('tools');
  });

  it('spaces out requests for one model, but not across models', async () => {
    const { provider, sentAt } = setUp([]);
    await provider.complete(request);
    await provider.complete({ ...request, model: 'model-b' });
    await provider.complete(request);
    expect(sentAt[1]).toBe(0);
    expect(sentAt[2]).toBeGreaterThanOrEqual(6_000);
  });

  it('never sends two requests for one model at once', async () => {
    const { provider, sentAt } = setUp([]);
    await Promise.all([provider.complete(request), provider.complete(request), provider.complete(request)]);
    expect(sentAt).toEqual([0, 6_500, 13_000]);
  });

  it('waits for tokens to refill when few are left', async () => {
    const { provider, sentAt } = setUp([
      () => ok({ 'x-ratelimit-remaining-tokens': '200', 'x-ratelimit-reset-tokens': '45s' }),
    ]);
    await provider.complete(request);
    await provider.complete(request);
    expect(sentAt[1]).toBe(45_000);
  });

  it('waits as long as Groq says after a rate limit', async () => {
    const { provider, sentAt } = setUp([() => fail(429, 'slow down', { 'retry-after': '20' }), ok]);
    await provider.complete(request);
    expect(sentAt).toEqual([0, 20_500]);
  });

  it.each([
    ['a long wait', () => fail(429, 'slow down', { 'retry-after': '3600' })],
    ['a daily limit message', () => fail(429, 'Limit reached on requests per day (RPD)', { 'retry-after': '5' })],
  ])('stops at once on %s', async (_name, answer) => {
    const { provider, calls } = setUp([answer]);
    expect(await errorFrom(provider.complete(request))).toBeInstanceOf(LlmDailyLimitError);
    expect(calls).toHaveLength(1);
  });

  it('retries outages, then gives up', async () => {
    const recovers = setUp([() => fail(503), () => new TypeError('fetch failed'), ok]);
    expect((await recovers.provider.complete(request)).text).toBe('{"a":1}');

    const down = setUp(Array.from({ length: 9 }, () => () => fail(503)));
    expect(await errorFrom(down.provider.complete(request))).toBeInstanceOf(LlmUnavailableError);
    expect(down.calls).toHaveLength(5);
  });

  it('does not retry a request that Groq rejects, and still serves the next one', async () => {
    const { provider, calls } = setUp([() => fail(400, 'bad schema'), ok]);
    expect((await errorFrom(provider.complete(request))).message).toContain('bad schema');
    expect(calls).toHaveLength(1);
    expect((await provider.complete(request)).text).toBe('{"a":1}');
  });

  it('never shows the API key', async () => {
    const { provider } = setUp([() => fail(401, `Invalid key ${KEY}`), () => fail(401, 'Bad gsk_other999')]);
    const first = await errorFrom(provider.complete(request));
    const second = await errorFrom(provider.complete(request));
    const everything = [first, second, provider]
      .flatMap((thing) => [inspect(thing, { depth: 9, showHidden: true }), JSON.stringify(thing), String(thing)])
      .join('\n');
    expect(everything).not.toMatch(/gsk_/);
    expect(first.message).toContain('[key removed]');
  });

  it('refuses an empty key', () => {
    expect(() => new GroqProvider({ apiKey: ' ' })).toThrow('empty');
  });
});

it('reads the durations Groq sends', () => {
  expect(parseDuration('7.66s')).toBe(7_660);
  expect(parseDuration('2m59.5s')).toBe(179_500);
  expect(parseDuration('120ms')).toBe(120);
});

describe('CachingProvider', () => {
  const folders: string[] = [];
  const newFolder = () => {
    const folder = mkdtempSync(join(tmpdir(), 'poguard-cache-'));
    folders.push(folder);
    return folder;
  };
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
  });

  it('asks once, then answers from disk, even in a new run', async () => {
    const folder = newFolder();
    const inner = new FakeProvider(() => ({ a: 1 }));
    const first = await new CachingProvider(inner, folder).complete(request);
    const laterRun = new CachingProvider(inner, folder);
    expect(await laterRun.complete(request)).toEqual(first);
    expect(inner.requests).toHaveLength(1);
    expect(laterRun.hits).toBe(1);
  });

  it('asks again when anything in the request changes', async () => {
    const inner = new FakeProvider(() => ({ a: 1 }));
    const cache = new CachingProvider(inner, newFolder());
    await cache.complete(request);
    await cache.complete({ ...request, model: 'model-b' });
    await cache.complete({ ...request, system: 'New prompt' });
    await cache.complete({ ...request, user: 'New email' });
    await cache.complete({ ...request, jsonSchema: { type: 'array' } });
    expect(inner.requests).toHaveLength(5);
  });

  it('does not keep errors', async () => {
    const inner = new FakeProvider((_request, call) => (call === 1 ? new LlmUnavailableError('down') : { a: 1 }));
    const cache = new CachingProvider(inner, newFolder());
    await errorFrom(cache.complete(request));
    expect((await cache.complete(request)).text).toBe('{"a":1}');
  });

  it('writes neither the API key nor the email', async () => {
    const folder = newFolder();
    const { provider } = setUp([ok]);
    await new CachingProvider(provider, folder).complete(request);
    const files = readdirSync(folder);
    expect(files).toHaveLength(1);
    const saved = readFileSync(join(folder, files[0]!), 'utf8');
    expect(saved).not.toContain(KEY);
    expect(saved).not.toContain('hello');
  });
});
