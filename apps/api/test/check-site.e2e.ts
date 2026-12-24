import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FakeProvider } from '@poguard/llm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { checkSite } from '../scripts/check-site.ts';
import { chooseLlm, type Reader } from '../src/llm/choose-provider.ts';
import { liveError } from '../src/llm/live-provider.ts';
import { PROXY_HEADER } from '../src/proxy.ts';
import { readSeedData } from '../src/seed/seed-data.ts';
import { seed } from '../src/seed/seed.ts';
import { NO_CLAIM, NO_FLAGS, TestApp, toExtraction } from './harness.ts';

const SECRET = 'a-secret-that-only-the-web-host-knows';
const VISITOR = '203.0.113.50';

/** What the web host does with apps/web/vercel.json. Each test can break one thing. */
const working = { sentSecret: SECRET, asleepFor: 0, overwritesAddress: true, hasHeaders: true };
let host = { ...working };
let groqIsDown = false;
let liveCalls = 0;
let app: TestApp;
let web: Server;
let site: string;

const live = (): Reader => ({
  name: 'groq',
  provider: new FakeProvider(({ schemaName }) => {
    liveCalls += 1;
    if (groqIsDown) return liveError('busy');
    return schemaName === 'safety_check' ? NO_FLAGS : toExtraction('PO-2001', { claim: NO_CLAIM, lines: [] });
  }),
});

beforeAll(async () => {
  app = await TestApp.start({ llm: { ...chooseLlm({}, readSeedData().emails, () => undefined), live }, proxySecret: SECRET });
  await seed(app.db);
  web = createServer(async (request, response) => {
    if (!request.url?.startsWith('/api/')) {
      response.setHeader('content-type', 'text/html');
      if (host.hasHeaders) response.setHeader('content-security-policy', "default-src 'self'");
      return response.end('<title>POGuard</title>');
    }
    if (host.asleepFor > 0) {
      host.asleepFor -= 1;
      response.statusCode = 503;
      return response.end('<html>Service waking up</html>');
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const claimed = request.headers['x-forwarded-for'];
    const answer = await fetch(app.url + request.url.slice('/api'.length), {
      method: request.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        cookie: request.headers.cookie ?? '',
        [PROXY_HEADER]: host.sentSecret,
        'x-forwarded-for': host.overwritesAddress || claimed === undefined ? VISITOR : String(claimed),
      },
      ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
    });
    response.statusCode = answer.status;
    for (const name of ['content-type', 'set-cookie', 'cache-control']) {
      const value = answer.headers.get(name);
      if (value !== null) response.setHeader(name, value);
    }
    return response.end(await answer.text());
  });
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  web.close();
  await app.stop();
});
beforeEach(() => {
  liveCalls = 0;
});
afterEach(() => {
  host = { ...working };
  groqIsDown = false;
});

async function run(options: { live?: boolean; api?: string } = {}) {
  const lines: string[] = [];
  const passed = await checkSite({ site, retryMs: 1, print: (line) => lines.push(line), ...options });
  expect(lines.join('\n')).not.toContain(SECRET);
  return { passed, output: lines.join('\n'), failed: lines.filter((line) => line.startsWith('FAIL')) };
}

it('passes a working site without using Groq', async () => {
  const { passed, output } = await run({ api: app.url });
  expect(output).not.toContain('FAIL');
  expect(passed).toBe(true);
  expect(output).toContain(`the API sees ${VISITOR}`);
  expect(liveCalls).toBe(0);
});

it('waits for an API that is asleep', async () => {
  host.asleepFor = 3;
  const { passed, output } = await run();
  expect(passed).toBe(true);
  expect(output).toContain('Waiting for the API to wake up');
});

it('sends one email to Groq only when asked', async () => {
  const { passed, output } = await run({ live: true });
  expect(output).toMatch(/PASS {2}Live Groq: Groq read the email in [\d.]+ seconds/);
  expect(passed).toBe(true);
  expect(liveCalls).toBe(2);
});

it.each([
  ['Groq does not answer', () => (groqIsDown = true), /Live Groq: Groq did not read the email \(busy/],
  ['the secrets differ', () => (host.sentSecret = 'wrong'), /API: the API refused the website \(403\)/],
  ['visitors can make up an address', () => (host.overwritesAddress = false), /Visitor address: a visitor can make one up/],
  ['the security headers are missing', () => (host.hasHeaders = false), /Web app: the security headers are missing/],
  ['the API never wakes up', () => (host.asleepFor = 1_000), /API: status 503, and not from the API/],
])('fails when %s', async (_name, breakIt, expected) => {
  breakIt();
  const { passed, failed } = await run({ live: true });
  expect(passed).toBe(false);
  expect(failed.join('\n')).toMatch(expected);
});

it('fails when anybody can call the API directly', async () => {
  const open = await TestApp.start();
  const { passed, failed } = await run({ api: open.url });
  await open.stop();
  expect(passed).toBe(false);
  expect(failed).toEqual([expect.stringMatching(/Direct access: the API answered 200/)]);
});
