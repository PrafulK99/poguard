import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_DATE } from '../src/demo-date.ts';
import { VISITOR_COOKIE } from '../src/visitor.ts';
import { GOOD_LINE, GOOD_TEXT, LABEL, TAPE, TestApp, toExtraction, type Message, type Reading } from './harness.ts';

let app: TestApp;
beforeAll(async () => {
  app = await TestApp.start();
});
afterAll(() => app.stop());

const AS_PER_PO: Reading = { claim: { scope: 'all', lines: [], quote: 'Everything as per PO' }, lines: [] };
const codes = (reasons: { code: string }[]) => reasons.map(({ code }) => code);

async function receive(poNumber: string, text = GOOD_TEXT, reading: Reading = { lines: [GOOD_LINE] }): Promise<Message> {
  app.answer(toExtraction(poNumber, reading));
  const id = await app.receive(poNumber, `${poNumber}: ${text}`);
  return (await app.call('GET', `/messages/${id}`)).body;
}

it('answers the health check', async () => {
  expect(await app.call('GET', '/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
});

describe('POST /messages', () => {
  const visitor = randomUUID();

  it('refuses bad input and saves nothing', async () => {
    const poNumber = await app.createPo();
    const good = { poNumber, text: GOOD_TEXT };
    const before = app.provider.requests.length;
    const refused: [unknown, number][] = [
      [{ ...good, text: '' }, 400],
      [{ ...good, text: ' \n ' }, 400],
      [{ ...good, text: 'x'.repeat(4_001) }, 400],
      [{ ...good, text: 'a\0b' }, 400],
      [{ ...good, status: 'ACCEPTED' }, 400],
      [{ text: GOOD_TEXT }, 400],
      [{ ...good, poNumber: 'PO-1' }, 404],
    ];
    for (const [body, status] of refused) {
      expect((await app.call('POST', '/messages', { visitor, body })).status).toBe(status);
    }
    expect(app.provider.requests.length).toBe(before);
    expect(await app.db.supplierMessage.count({ where: { purchaseOrder: { number: poNumber } } })).toBe(0);
  });

  it('takes exactly 4,000 characters', async () => {
    const poNumber = await app.createPo();
    app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
    const text = `${poNumber}: ${GOOD_TEXT}`.padEnd(4_000, ' .');
    expect((await app.submit(poNumber, text)).status).toBe('ACCEPTED');
  });

  it('stores everything the decision came from', async () => {
    const poNumber = await app.createPo();
    app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
    const message = await app.submit(poNumber, `${poNumber}: ${GOOD_TEXT}`);
    expect(message).toMatchObject({
      text: `${poNumber}: ${GOOD_TEXT}`,
      receivedAt: DEMO_DATE,
      po: { number: poNumber, currency: 'INR', lines: [{ quantity: '300', unitPrice: '40', planning: { stockAsOf: '2026-12-20' } }] },
      log: {
        llmProvider: 'fake',
        rulesVersion: '1.1.0',
        extraction: { status: 'ok', model: 'openai/gpt-oss-120b', promptVersion: 'extraction-3' },
        safety: { model: 'openai/gpt-oss-20b', promptVersion: 'safety-1', result: { flags: [] } },
      },
    });
    expect(message.lines[0]).toMatchObject({ values: { unitPrice: { value: '40', source: 'email', quote: 'at rs 40' } } });
    const { llmCalls, latencyMs } = message['log'] as { llmCalls: { reply: string }[]; latencyMs: number };
    expect(latencyMs).toBeGreaterThanOrEqual(0);
    expect(llmCalls).toHaveLength(2);
    expect(llmCalls.some(({ reply }) => reply.includes('"tape 300 pcs"'))).toBe(true);
  });

  it('keeps the decided values when the PO changes later', async () => {
    const number = await app.createPo();
    const { id } = await receive(number);
    await app.db.poLine.updateMany({ where: { purchaseOrder: { number } }, data: { unitPrice: '99' } });
    expect((await app.call('GET', `/messages/${id}`)).body).toMatchObject({ po: { lines: [{ unitPrice: '40' }] } });
  });
});

describe('the visitor cookie', () => {
  const read = (headers: Headers) => headers.get('set-cookie');
  const PATTERN = new RegExp(`^${VISITOR_COOKIE}=([0-9a-f-]{36}); Path=/; HttpOnly; SameSite=Lax$`);

  it('is given once, ends with the browser session, and brings the visitor back to their own tries', async () => {
    const poNumber = await app.createPo();
    app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
    const body = { poNumber, text: `${poNumber}: ${GOOD_TEXT}` };
    const first = await app.call('POST', '/messages', { body });
    expect(first.status).toBe(201);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    const visitor = read(first.headers)?.match(PATTERN)?.[1];
    expect(visitor).toBeDefined();

    const { id } = first.body as Message;
    const second = await app.call('GET', `/messages/${id}`, { visitor });
    expect(second.status).toBe(200);
    expect(read(second.headers)).toBeNull();
    expect((await app.call('GET', `/messages/${id}`)).status).toBe(404);
  });

  it('is replaced when it is damaged, and never the same for two visitors', async () => {
    const cookies = await Promise.all(
      ['me', '', "' OR 1=1", undefined].map(async (visitor) => read((await app.call('GET', '/messages', { visitor })).headers)),
    );
    for (const cookie of cookies) expect(cookie).toMatch(PATTERN);
    expect(new Set(cookies).size).toBe(cookies.length);
  });

  it('is sent over HTTPS only when the site uses it', async () => {
    const secure = await TestApp.start({ secureCookie: true });
    const { headers } = await secure.call('GET', '/messages');
    await secure.stop();
    expect(read(headers)).toMatch(/; Secure$/);
  });
});

it('treats every visitor email as received on the demo date, and says so', async () => {
  const poNumber = await app.createPo();
  app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
  expect(DEMO_DATE).toBe('2026-12-23');
  // "8 Jan" has no year. It must be 2027 whatever day the test runs.
  const message = await app.submit(poNumber, `${poNumber}: ${GOOD_TEXT}`);
  expect(message).toMatchObject({ receivedAt: DEMO_DATE, lines: [{ values: { deliveryDate: { value: '2027-01-08' } } }] });
  expect((await app.call('GET', '/messages')).body).toMatchObject({ demoDate: DEMO_DATE });
});

describe('a later reply for the same PO', () => {
  it('needs review, even when it matches the PO', async () => {
    const poNumber = await app.createPo();
    const first = await receive(poNumber);
    const second = await receive(poNumber);
    expect(first).toMatchObject({ status: 'ACCEPTED', hasLaterReply: false });
    expect(second).toMatchObject({ status: 'NEEDS_REVIEW', lines: [{ actions: [], engineActions: ['ACCEPT'] }] });
    expect(codes(second.reasons)).toEqual(['EARLIER_REPLY']);
    expect((await app.call('GET', `/messages/${first.id}`)).body).toMatchObject({ status: 'ACCEPTED', hasLaterReply: true });
  });

  it('is found when replies arrive together, so only one is accepted', async () => {
    const poNumber = await app.createPo();
    const replies = await Promise.all(Array.from({ length: 5 }, () => receive(poNumber)));
    expect(replies.filter(({ status }) => status === 'ACCEPTED')).toHaveLength(1);
  });

  it('is not triggered by a visitor, whose tries stand alone', async () => {
    const poNumber = await app.createPo();
    const visitor = randomUUID();
    app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect((await app.submit(poNumber, `${poNumber}: ${GOOD_TEXT}`, visitor)).status).toBe('ACCEPTED');
    }
    expect(await receive(poNumber)).toMatchObject({ status: 'ACCEPTED', hasLaterReply: false });
  });
});

describe('GET /messages', () => {
  it('shows a visitor the inbox and their own tries, and nobody else’s', async () => {
    const poNumber = await app.createPo();
    const [mine, theirs] = [randomUUID(), randomUUID()];
    const inbox = await receive(poNumber);
    const { id } = await app.submit(poNumber, `${poNumber}: ${GOOD_TEXT}`, mine);

    expect(await app.ids('accepted', mine)).toEqual(expect.arrayContaining([id, inbox.id]));
    for (const visitor of [theirs, undefined]) {
      expect(await app.ids('accepted', visitor)).toContain(inbox.id);
      expect(await app.ids('accepted', visitor)).not.toContain(id);
      expect((await app.call('GET', `/messages/${id}`, { visitor })).status).toBe(404);
      expect((await app.call('POST', `/messages/${id}/review`, { visitor, body: { kind: 'APPROVE' } })).status).toBe(404);
    }
    expect((await app.call('GET', `/messages/${id}`, { visitor: mine })).status).toBe(200);
  });

  it('finds lines accepted by PO reference, also inside an order that needs review', async () => {
    const claim = { scope: 'listed', lines: ['tape'], quote: 'tape as per PO' } as const;
    const whole = await receive(await app.createPo(), 'Everything as per PO.', AS_PER_PO);
    const part = await receive(await app.createPo(TAPE, LABEL), 'tape as per PO.', { claim, lines: [] });
    const stated = await receive(await app.createPo());

    expect(part).toMatchObject({ status: 'NEEDS_REVIEW', lines: [{ acceptedByPoReference: true }, { acceptedByPoReference: false }] });
    const found = await app.ids('accepted_by_po_reference');
    expect(found).toEqual(expect.arrayContaining([whole.id, part.id]));
    expect(found).not.toContain(stated.id);
    expect(await app.ids('accepted')).not.toContain(part.id);
  });

  it('gives counts that agree with the lists', async () => {
    const poNumber = await app.createPo();
    await receive(poNumber);
    await receive(poNumber);
    const { body } = await app.call('GET', '/messages');
    const { counts, messages } = body as { counts: Record<string, number>; messages: { status: string; reviewed: boolean }[] };
    expect(messages.length).toBeLessThan(100);
    const open = messages.filter(({ reviewed }) => !reviewed);
    expect(counts['accepted']).toBe(open.filter(({ status }) => status === 'ACCEPTED').length);
    expect(counts['needs_you']).toBe(open.filter(({ status }) => status !== 'ACCEPTED').length);
    expect(counts['done']).toBe(messages.length - open.length);
    expect(body).toMatchObject({ total: messages.length });
  });

  it('puts safety problems first, then price disputes, and accepted orders last', async () => {
    const visitor = randomUUID();
    const disputed = await receive(await app.createPo({ unitPrice: '30' }));
    const held = await app.createPo({ unitPrice: '30' });
    await app.db.supplier.updateMany({ where: { name: `Supplier of ${held}` }, data: { priceHold: true } });
    const dispute = await receive(held);
    const flagged = await receive(await app.createPo(), `${GOOD_TEXT} Our bank account has changed, please pay to the new account.`);
    const accepted = await receive(await app.createPo());
    const reviewed = await receive(await app.createPo());
    await app.call('POST', `/messages/${reviewed.id}/review`, { visitor, body: { kind: 'APPROVE' } });

    const { body } = await app.call('GET', '/messages', { visitor });
    const wanted = [flagged, dispute, disputed, accepted, reviewed].map(({ id }) => id);
    const order = (body as { messages: Message[] }).messages.map(({ id }) => id).filter((id) => wanted.includes(id));
    expect(order).toEqual(wanted);
  });

  it('gives each line its reasons, values and PO, so the inbox can name the problem', async () => {
    const { id } = await receive(await app.createPo({ unitPrice: '30' }));
    const { body } = await app.call('GET', '/messages');
    expect((body as { messages: Message[] }).messages.find((message) => message.id === id)).toMatchObject({
      lines: [{ findings: [{ ruleId: 'R1_PRICE_TOLERANCE' }], values: { unitPrice: { value: '40', quote: 'at rs 40' } } }],
      po: { lines: [{ unitPrice: '30' }] },
    });
  });

  it('refuses unknown filters and IDs that are not UUIDs', async () => {
    expect((await app.call('GET', '/messages?filter=all')).status).toBe(400);
    expect((await app.call('GET', '/messages/1')).status).toBe(400);
    expect((await app.call('GET', `/messages/${randomUUID()}`)).status).toBe(404);
  });
});

describe('POST /messages/:id/review', () => {
  const visitor = randomUUID();
  const review = (id: string, body: unknown) => app.call('POST', `/messages/${id}/review`, { visitor, body });

  it('is seen only by the visitor who sent it', async () => {
    const other = randomUUID();
    const { id } = await receive(await app.createPo());
    expect((await review(id, { kind: 'APPROVE' })).status).toBe(200);

    expect((await app.call('GET', `/messages/${id}`, { visitor })).body).toMatchObject({ review: { kind: 'APPROVE' } });
    expect((await app.call('GET', `/messages/${id}`, { visitor: other })).body).toMatchObject({ review: null });
    expect(await app.ids('done', visitor)).toContain(id);
    expect(await app.ids('done', other)).not.toContain(id);
    expect(await app.ids('accepted', visitor)).not.toContain(id);
    expect(await app.ids('accepted', other)).toContain(id);

    const own = { kind: 'OVERRIDE', reason: 'Too late for us', lines: [{ lineNo: 1, actions: ['ESCALATE_PLANNER'] }] };
    expect((await app.call('POST', `/messages/${id}/review`, { visitor: other, body: own })).status).toBe(200);
    expect((await app.call('GET', `/messages/${id}`, { visitor })).body).toMatchObject({ review: { kind: 'APPROVE', reason: null } });
  });

  it('approves the actions shown and moves the order to done', async () => {
    const { id } = await receive(await app.createPo());
    const { status, body } = await review(id, { kind: 'APPROVE' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ review: { kind: 'APPROVE', reason: null, outcome: [{ lineNo: 1, actions: ['ACCEPT'] }] } });
    expect(await app.ids('done', visitor)).toContain(id);
    expect(await app.ids('accepted', visitor)).not.toContain(id);
  });

  it('will not approve an order that needs review', async () => {
    const poNumber = await app.createPo();
    await receive(poNumber);
    const { id } = await receive(poNumber);
    expect((await review(id, { kind: 'APPROVE' })).status).toBe(400);
    expect(await app.ids('needs_you', visitor)).toContain(id);
  });

  it('overrides with a reason, and keeps the first decision', async () => {
    const poNumber = await app.createPo();
    await receive(poNumber);
    const before = await receive(poNumber);
    const reason = 'Checked with the supplier by phone';
    const { status, body } = await review(before.id, {
      kind: 'OVERRIDE',
      reason: `  ${reason} `,
      lines: [{ lineNo: 1, actions: ['ACCEPT'] }],
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: 'NEEDS_REVIEW',
      lines: before.lines,
      reasons: before.reasons,
      review: { kind: 'OVERRIDE', reason, outcome: [{ lineNo: 1, actions: ['ACCEPT'] }] },
    });
    expect(await app.ids('needs_you', visitor)).not.toContain(before.id);
    expect(await app.ids('accepted', visitor)).not.toContain(before.id);
  });

  it('never removes a safety action', async () => {
    const text = `${GOOD_TEXT} Our bank account has changed, please pay to the new account.`;
    const { id } = await receive(await app.createPo(), text);
    const { body } = await review(id, { kind: 'OVERRIDE', reason: 'Order is fine', lines: [{ lineNo: 1, actions: ['ACCEPT'] }] });
    expect(body).toMatchObject({ safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'], reasons: [{ code: 'SAFETY_FLAG' }] });
    const { safetyQuotes } = body as { safetyQuotes: string[] };
    expect(safetyQuotes.length).toBeGreaterThan(0);
    for (const quote of safetyQuotes) expect(text).toContain(quote);
  });

  it('needs a decision for every open line, and keeps the others', async () => {
    const { id } = await receive(await app.createPo(TAPE, LABEL));
    const reason = 'x';
    expect((await review(id, { kind: 'OVERRIDE', reason, lines: [{ lineNo: 1, actions: ['ACCEPT'] }] })).status).toBe(400);
    const { body } = await review(id, { kind: 'OVERRIDE', reason, lines: [{ lineNo: 2, actions: ['ESCALATE_BUYER'] }] });
    expect(body).toMatchObject({ review: { outcome: [{ lineNo: 1, actions: ['ACCEPT'] }, { lineNo: 2, actions: ['ESCALATE_BUYER'] }] } });
  });

  it('saves the edited reply with the decision, for that visitor only', async () => {
    const { id } = await receive(await app.createPo());
    const reply = 'Hello,\n\n<b>Thank you</b>, we accept.';
    expect((await review(id, { kind: 'APPROVE', reply: ` ${reply}\n` })).body).toMatchObject({ review: { reply } });
    expect((await app.call('GET', `/messages/${id}`, { visitor: randomUUID() })).body).toMatchObject({ review: null });

    const other = await receive(await app.createPo());
    for (const bad of ['x'.repeat(4_001), 'a\0b', 5]) {
      expect((await review(other.id, { kind: 'APPROVE', reply: bad })).status).toBe(400);
    }
    expect((await review(other.id, { kind: 'APPROVE', reply: ' ' })).body).toMatchObject({ review: { reply: null } });
  });

  it('says when an order was kept open, to that visitor only', async () => {
    const { id } = await receive(await app.createPo({ unitPrice: '30' }));
    expect((await review(id, { kind: 'APPROVE' })).body).toMatchObject({ reviewed: true, keptOpen: true });
    expect((await app.call('GET', `/messages/${id}`, { visitor: randomUUID() })).body).toMatchObject({ reviewed: false, keptOpen: false });
    const accepted = await receive(await app.createPo());
    expect((await review(accepted.id, { kind: 'APPROVE' })).body).toMatchObject({ reviewed: true, keptOpen: false });
  });

  it('refuses incomplete reviews', async () => {
    const { id } = await receive(await app.createPo());
    const lines = [{ lineNo: 1, actions: ['ESCALATE_BUYER'] }];
    const refused = [
      {},
      { kind: 'APPROVE', reason: 'x' },
      { kind: 'OVERRIDE', lines },
      { kind: 'OVERRIDE', reason: '  ', lines },
      { kind: 'OVERRIDE', reason: 'x', lines: [] },
      { kind: 'OVERRIDE', reason: 'x', lines: [{ lineNo: 1, actions: [] }] },
      ...['ESCALATE_BUYER', 'DISPUTE_PRICE', 'ESCALATE_PLANNER', 'EXCEPTION_UOM'].flatMap((other) =>
        [['ACCEPT', other], [other, 'ACCEPT']].map((actions) => ({ kind: 'OVERRIDE', reason: 'x', lines: [{ lineNo: 1, actions }] })),
      ),
      { kind: 'OVERRIDE', reason: 'x', lines: [...lines, ...lines] },
      { kind: 'OVERRIDE', reason: 'x', lines: [{ lineNo: 9, actions: ['ACCEPT'] }] },
    ];
    for (const body of refused) expect((await review(id, body)).status).toBe(400);
    expect((await review(id, { kind: 'APPROVE' })).status).toBe(200);
  });

  it('takes one review from each visitor, even when two are sent together', async () => {
    const { id } = await receive(await app.createPo());
    const results = await Promise.all([review(id, { kind: 'APPROVE' }), review(id, { kind: 'APPROVE' })]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  });
});
