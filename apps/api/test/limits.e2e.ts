import { randomUUID } from 'node:crypto';
import { FakeProvider } from '@poguard/llm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteExpiredVisitorData } from '../src/cleanup.ts';
import { LIMITS } from '../src/limits.ts';
import type { Reader } from '../src/llm/choose-provider.ts';
import { PROXY_HEADER } from '../src/proxy.ts';
import { GOOD_LINE, GOOD_TEXT, NO_FLAGS, TestApp, toExtraction, type Message } from './harness.ts';

const SECRET = 'a-secret-that-only-the-web-host-knows';
let app: TestApp;
let poNumber: string;
let liveCalls = 0;
const live = (): Reader => ({
  name: 'groq',
  provider: new FakeProvider(({ schemaName }) => {
    liveCalls += 1;
    return schemaName === 'safety_check' ? NO_FLAGS : toExtraction(poNumber, { lines: [GOOD_LINE] });
  }),
});

beforeAll(async () => {
  app = await TestApp.start({ llm: { live }, proxySecret: SECRET });
  poNumber = await app.createPo();
});
afterAll(() => app.stop());
beforeEach(async () => {
  // Only this file makes live tries, so only its rows are removed.
  await app.db.usageCount.deleteMany({ where: { kind: 'live' } });
  liveCalls = 0;
});

let lastAddress = 0;
/** A new address for each test, so tests do not use up each other's limits. */
const newAddress = () => `203.0.113.${(lastAddress += 1)}`;
const from = (address: string) => ({ [PROXY_HEADER]: SECRET, 'x-forwarded-for': address });
const submit = (address: string, { visitor = randomUUID() as string, text = `${poNumber}: ${GOOD_TEXT}` } = {}) =>
  app.call('POST', '/messages', { visitor, body: { poNumber, text }, headers: from(address) });
const statuses = async (calls: Promise<{ status: number }>[]) => (await Promise.all(calls)).map(({ status }) => status).sort();
const times = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make);

describe('live tries', () => {
  it('gives each visitor 5, even when they are sent at the same moment', async () => {
    const [visitor, address] = [randomUUID(), newAddress()];
    const { visitor: limit } = LIMITS.live;
    expect(await statuses(times(limit + 3, () => submit(address, { visitor })))).toEqual([...times(limit, () => 201), 429, 429, 429]);
    // Safety and extraction for each allowed try, and nothing for the refused ones.
    expect(liveCalls).toBe(limit * 2);
    const { body } = await submit(address, { visitor });
    expect(body).toMatchObject({ message: 'You have used your 5 live tries for 24 hours. The examples still work.' });
    // Another person in the same office is not affected.
    expect((await submit(address)).status).toBe(201);
  });

  it('gives each address 15, however many cookies it uses', async () => {
    const address = newAddress();
    const { address: limit } = LIMITS.live;
    expect(await statuses(times(limit + 1, () => submit(address)))).toEqual([...times(limit, () => 201), 429]);
    expect((await submit(address)).body).toMatchObject({ message: 'Your network has used its 15 live tries for 24 hours. The examples still work.' });
    expect((await submit(newAddress())).status).toBe(201);
  });

  it('stops calling Groq after 40 for everyone, sends the order to review and says why', async () => {
    const { everyone } = LIMITS.live;
    await app.db.usageCount.createMany({ data: times(everyone - 1, () => ({ kind: 'live', visitorId: randomUUID(), ipHash: 'x' })) });
    expect((await submit(newAddress())).body).toMatchObject({ status: 'ACCEPTED', liveProblem: null });
    liveCalls = 0;
    const { status, body } = await submit(newAddress(), { text: 'Our bank account has changed, please pay to the new account.' });
    expect(status).toBe(201);
    // The code patterns still find what they can.
    expect(body).toMatchObject({ status: 'NEEDS_REVIEW', liveProblem: 'daily_limit', safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'] });
    expect(liveCalls).toBe(0);
  });

  it('counts again after 24 hours', async () => {
    const [visitor, address] = [randomUUID(), newAddress()];
    await Promise.all(times(LIMITS.live.visitor, () => submit(address, { visitor })));
    expect((await submit(address, { visitor })).status).toBe(429);
    await app.db.$executeRaw`UPDATE usage_counts SET created_at = created_at - interval '24 hours 1 minute' WHERE visitor_id = ${visitor}::uuid`;
    expect((await submit(address, { visitor })).status).toBe(201);
  });

  it('never limits or sends an example, even when every live try is gone', async () => {
    const [visitor, address] = [randomUUID(), newAddress()];
    await Promise.all(times(LIMITS.live.visitor, () => submit(address, { visitor })));
    liveCalls = 0;
    app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
    const { status, body } = await submit(address, { visitor, text: `stored ${poNumber}: ${GOOD_TEXT}` });
    expect(status).toBe(201);
    expect((body as Message & { log: { llmProvider: string } }).log.llmProvider).toBe('fake');
    expect(liveCalls).toBe(0);
  });

  it('calls no LLM and saves nothing when the limits cannot be counted', async () => {
    const visitor = randomUUID();
    // Breaks the count for this visitor only.
    await app.db.$executeRawUnsafe(`ALTER TABLE usage_counts ADD CONSTRAINT broken CHECK (visitor_id <> '${visitor}') NOT VALID`);
    try {
      expect((await submit(newAddress(), { visitor })).status).toBe(500);
      expect(liveCalls).toBe(0);
      expect(await app.db.supplierMessage.count({ where: { visitorId: visitor } })).toBe(0);
    } finally {
      await app.db.$executeRaw`ALTER TABLE usage_counts DROP CONSTRAINT broken`;
    }
  });
});

describe('submissions and reviews', () => {
  it('stops a visitor after 60 in an hour, and an address after 180', async () => {
    const [visitor, address] = [randomUUID(), newAddress()];
    const used = (visitorId: string, ipHash: string, count: number) =>
      app.db.usageCount.createMany({ data: times(count, () => ({ kind: 'save', visitorId, ipHash })) });
    const text = 'stored text';
    await submit(address, { visitor, text });
    const { ipHash } = await app.db.usageCount.findFirstOrThrow({ where: { visitorId: visitor } });

    await used(visitor, 'elsewhere', LIMITS.save.visitor - 2);
    expect((await submit(address, { visitor, text })).status).toBe(201);
    const refused = await submit(address, { visitor, text });
    expect(refused).toMatchObject({ status: 429, body: { message: 'That is a lot of requests in one hour. Try again later.' } });
    const { id } = await app.db.supplierMessage.findFirstOrThrow({ where: { visitorId: visitor } });
    const review = { kind: 'OVERRIDE', reason: 'x', lines: [{ lineNo: 1, actions: ['ESCALATE_BUYER'] }] };
    expect((await app.call('POST', `/messages/${id}/review`, { visitor, body: review, headers: from(address) })).status).toBe(429);

    expect((await submit(address, { text })).status).toBe(201);
    await used(randomUUID(), ipHash, LIMITS.save.address);
    expect((await submit(address, { text })).status).toBe(429);
  });
});

describe('the visitor address', () => {
  const addressSeen = async (headers: Record<string, string>) =>
    ((await app.call('GET', '/status', { headers })).body as { yourAddress: string }).yourAddress;

  it('is the first one in the list, because hosts behind the web host add theirs to the end', async () => {
    expect(await addressSeen(from('198.51.100.7, 10.0.0.1, 172.16.0.9'))).toBe('198.51.100.7');
  });

  it('is saved only as a code, and the cleanup deletes it', async () => {
    const [visitor, address] = [randomUUID(), newAddress()];
    await submit(address, { visitor });
    const rows = await app.db.usageCount.findMany({ where: { visitorId: visitor } });
    expect(rows.map(({ kind }) => kind).sort()).toEqual(['live', 'save']);
    expect(JSON.stringify(rows)).not.toContain(address);
    await app.db.$executeRaw`UPDATE usage_counts SET created_at = now() - interval '24 hours 1 minute' WHERE visitor_id = ${visitor}::uuid`;
    await deleteExpiredVisitorData(app.db);
    expect(await app.db.usageCount.count({ where: { visitorId: visitor } })).toBe(0);
  });

  it('counts a whole IPv6 home network as one address', async () => {
    const limit = LIMITS.live.address;
    let host = 0;
    const own = () => submit(`2001:db8:1:2:${(host += 1).toString(16)}::9`);
    await Promise.all(times(limit, own));
    expect((await own()).status).toBe(429);
    expect((await submit('2001:db8:1:3::9')).status).toBe(201);
  });
});

describe('requests that did not come through the web host', () => {
  it.each([
    ['without the secret', {}],
    ['with a wrong secret', { [PROXY_HEADER]: `${SECRET}x` }],
    ['with a made-up address', { 'x-forwarded-for': '198.51.100.7' }],
  ])('are refused %s', async (_name, headers) => {
    for (const path of ['/messages', '/purchase-orders', '/evals', '/status', '/nothing']) {
      const { status, body, headers: sent } = await app.call('GET', path, { headers });
      expect([path, status]).toEqual([path, 403]);
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(sent.get('set-cookie')).toBeNull();
    }
    expect((await app.call('POST', '/messages', { headers, body: { poNumber, text: GOOD_TEXT } })).status).toBe(403);
    expect(liveCalls).toBe(0);
  });

  it('can still ask whether the API is awake, and nothing more', async () => {
    expect(await app.call('GET', '/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
    expect((await app.call('GET', '/health/../messages')).status).toBe(403);
    expect((await app.call('GET', '/messages?/health')).status).toBe(403);
  });
});
