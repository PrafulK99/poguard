import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SamplePurchaseOrders } from '../src/contract.ts';
import { connect, requireUtc } from '../src/database.ts';
import { DEMO_DATE } from '../src/demo-date.ts';
import type { Prisma } from '../src/generated/prisma/client.ts';
import { sampleProvider } from '../src/llm/sample-provider.ts';
import { Pipeline } from '../src/messages/pipeline.ts';
import { readSeedData } from '../src/seed/seed-data.ts';
import { seed } from '../src/seed/seed.ts';
import { GOOD_LINE, GOOD_TEXT, TestApp, toExtraction, type Message } from './harness.ts';

let app: TestApp;
beforeAll(async () => {
  app = await TestApp.start();
});
afterAll(() => app.stop());

const EXTRACTION = {
  status: 'ok',
  safety: {},
  llmCalls: [],
  extractionModel: 'x',
  extractionPrompt: 'x',
  safetyModel: 'x',
  safetyPrompt: 'x',
  provider: 'fake',
};
const REASON = [{ code: 'EARLIER_REPLY', message: 'x' }];

describe('an interrupted email', () => {
  /** It must be saved, wait for a person, and leave no half-written log. */
  async function expectUnfinished(poNumber: string, visitor: string) {
    const { id } = await app.db.supplierMessage.findFirstOrThrow({ where: { purchaseOrder: { number: poNumber } } });
    expect((await app.call('GET', `/messages/${id}`, { visitor })).body).toMatchObject({
      status: 'NEEDS_REVIEW',
      finished: false,
      lines: [],
      log: null,
    });
    expect(await app.ids('needs_you', visitor)).toContain(id);
    expect(await app.ids('accepted', visitor)).not.toContain(id);
    expect(await app.db.extraction.count({ where: { messageId: id } })).toBe(0);
    expect(await app.db.decision.count({ where: { messageId: id } })).toBe(0);
    return id;
  }

  it('is never accepted when the LLM code breaks', async () => {
    const poNumber = await app.createPo();
    const visitor = randomUUID();
    app.answer(new TypeError('a bug'));
    const { status } = await app.call('POST', '/messages', { visitor, body: { poNumber, text: GOOD_TEXT } });
    expect(status).toBe(500);
    const id = await expectUnfinished(poNumber, visitor);

    const approve = await app.call('POST', `/messages/${id}/review`, { visitor, body: { kind: 'APPROVE' } });
    expect(approve.status).toBe(400);
    const body = { kind: 'OVERRIDE', reason: 'Read by hand', lines: [{ lineNo: 1, actions: ['ESCALATE_BUYER'] }] };
    expect((await app.call('POST', `/messages/${id}/review`, { visitor, body })).status).toBe(200);
  });

  it('is never accepted when saving stops halfway', async () => {
    // The order and its log are written first, then this makes the lines fail.
    await app.db.$executeRawUnsafe(
      `ALTER TABLE decision_lines ADD CONSTRAINT test_failure CHECK (item <> 'breaks when saved')`,
    );
    const poNumber = await app.createPo({ item: 'breaks when saved', aliases: ['tape'] });
    const visitor = randomUUID();
    app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
    const { status } = await app.call('POST', '/messages', { visitor, body: { poNumber, text: `${poNumber}: ${GOOD_TEXT}` } });
    expect(status).toBe(500);
    await expectUnfinished(poNumber, visitor);
  });
});

it('does not start on a connection that is not in UTC', async () => {
  await expect(requireUtc(app.db)).resolves.toBeUndefined();
  // A hosted pooler can ignore the setting we send. Here the address overrules it, with the same effect.
  const url = new URL(process.env['TEST_DATABASE_URL']!);
  url.searchParams.set('options', '-c timezone=Asia/Kolkata');
  const db = connect(url.href);
  await expect(requireUtc(db)).rejects.toThrow('must use UTC, but it uses Asia/Kolkata');
  await db.$disconnect();
});

it('saves the right time, whatever time zone the server is in', async () => {
  const poNumber = await app.createPo();
  app.answer(toExtraction(poNumber, { lines: [GOOD_LINE] }));
  const { id } = await app.submit(poNumber, `${poNumber}: ${GOOD_TEXT}`);
  const [row] = await app.db.$queryRaw<{ zone: string; age: number }[]>`
    SELECT current_setting('TimeZone') AS zone, extract(epoch FROM now() - created_at)::int AS age
    FROM supplier_messages WHERE id = ${id}::uuid`;
  expect(row?.zone).toBe('UTC');
  expect(Math.abs(row!.age)).toBeLessThan(60);
  const { createdAt } = await app.db.supplierMessage.findUniqueOrThrow({ where: { id } });
  expect(Math.abs(Date.now() - createdAt.getTime())).toBeLessThan(60_000);
});

describe('the database itself', () => {
  type LineData = Omit<Prisma.DecisionLineUncheckedCreateInput, 'messageId'>;
  const goodLine: LineData = {
    lineNo: 1,
    item: 'tape',
    status: 'ACCEPTED',
    actions: ['ACCEPT'],
    reasons: [],
    copiedFields: [],
    acceptedByPoReference: false,
    detail: {},
  };
  const reviewLine: LineData = { ...goodLine, status: 'NEEDS_REVIEW', actions: [] };

  async function write(decision: Partial<Prisma.DecisionUncheckedCreateInput>, lines: LineData[]) {
    const number = await app.createPo();
    const { id: purchaseOrderId } = await app.db.purchaseOrder.findUniqueOrThrow({ where: { number } });
    const { id: messageId } = await app.db.supplierMessage.create({
      data: { purchaseOrderId, text: 'x', receivedAt: new Date(DEMO_DATE) },
    });
    await app.db.$transaction([
      app.db.decision.create({
        data: {
          messageId,
          status: 'ACCEPTED',
          safetyActions: [],
          reasons: [],
          unmatched: [],
          rulesVersion: 'x',
          poSnapshot: {},
          latencyMs: 0,
          ...decision,
        },
      }),
      ...lines.map((line) => app.db.decisionLine.create({ data: { ...line, messageId } })),
    ]);
    return messageId;
  }

  it('takes a clean accepted order', async () => {
    await expect(write({}, [goodLine])).resolves.toBeTypeOf('string');
  });

  it.each<[string, Partial<Prisma.DecisionUncheckedCreateInput>, LineData[]]>([
    ['an accepted order with a review reason', { reasons: REASON }, [goodLine]],
    ['an accepted order with a safety action', { safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'] }, [goodLine]],
    ['a safety action without review', { status: 'EXCEPTION', safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'] }, [reviewLine]],
    ['an accepted order without lines', {}, []],
    ['an accepted order with an open line', {}, [reviewLine]],
    ['reasons that are not a list', { reasons: {} }, [goodLine]],
    ['an accepted line in an email that needs review', { status: 'NEEDS_REVIEW', reasons: REASON }, [goodLine]],
    ['an accepted line with a review reason', { status: 'NEEDS_REVIEW' }, [{ ...goodLine, reasons: REASON }]],
    ['ACCEPT on a line that needs review', { status: 'NEEDS_REVIEW' }, [{ ...reviewLine, actions: ['ACCEPT'] }]],
    ['ACCEPT beside another action', {}, [{ ...goodLine, actions: ['ACCEPT', 'ESCALATE_BUYER'] }]],
    ['an accepted line without ACCEPT', {}, [{ ...goodLine, actions: [] }]],
    ['copied values without the mark', {}, [{ ...goodLine, copiedFields: ['quantity'] }]],
  ])('refuses %s', async (_name, decision, lines) => {
    await expect(write(decision, lines)).rejects.toThrow();
  });

  it('refuses a missing list of actions, which a check alone would let through', async () => {
    const messageId = await write({ status: 'NEEDS_REVIEW' }, []);
    await expect(
      app.db.$executeRaw`INSERT INTO decision_lines
        VALUES (${messageId}::uuid, 1, 'tape', 'ACCEPTED', NULL, '[]', '{}', false, '{}')`,
    ).rejects.toThrow(/null value/);
  });

  it.each(['supplier_messages', 'extractions', 'decisions', 'decision_lines', 'human_reviews'])(
    'never changes or empties %s',
    async (table) => {
      // Deletes are checked row by row, so there must be a row.
      const messageId = await write({}, [goodLine]);
      await app.db.humanReview.create({ data: { messageId, visitorId: randomUUID(), kind: 'APPROVE', outcome: [] } });
      await app.db.extraction.create({ data: { ...EXTRACTION, messageId } });
      const column = table === 'supplier_messages' ? 'id' : 'message_id';
      for (const statement of [`UPDATE ${table} SET ${column} = ${column}`, `DELETE FROM ${table}`, `TRUNCATE ${table} CASCADE`]) {
        await expect(app.db.$executeRawUnsafe(statement)).rejects.toThrow(/append-only/);
      }
    },
  );

  it('refuses an override without a reason', async () => {
    const messageId = await write({}, [goodLine]);
    await expect(
      app.db.humanReview.create({ data: { messageId, visitorId: randomUUID(), kind: 'OVERRIDE', reason: '  ', outcome: [] } }),
    ).rejects.toThrow();
  });
});

describe('seed data', () => {
  it('gives every email the decision written beside it, and is safe to run twice', async () => {
    const { emails } = readSeedData();
    expect((await seed(app.db)).emails).toBe(emails.length);
    expect((await seed(app.db)).emails).toBe(0);
    for (const { id, expected } of emails) {
      const saved = await app.db.supplierMessage.findUniqueOrThrow({
        where: { sampleId: id },
        include: { decision: { include: { lines: { orderBy: { lineNo: 'asc' } } } } },
      });
      const actual = { status: saved.decision?.status, lines: saved.decision?.lines.map(({ actions }) => actions) };
      expect(actual, id).toEqual(expected);
    }
  });

  it('gives visitors the sample POs with examples, but never the stored answers', async () => {
    const { status, body } = await app.call('GET', '/purchase-orders');
    expect(status).toBe(200);
    const { purchaseOrders, ...rest } = body as SamplePurchaseOrders;
    expect(rest).toEqual({ demoDate: DEMO_DATE, liveLlm: false, liveTriesPerVisitor: 5 });
    expect(purchaseOrders.map(({ number }) => number)).toEqual(readSeedData().purchaseOrders.map(({ number }) => number));
    expect(purchaseOrders[0]).toMatchObject({ supplier: 'Suncrest Spices', lines: [{ quantity: '1000', unitPrice: '150', needDate: '2027-01-10' }] });
    const examples = purchaseOrders.flatMap((po) => po.examples);
    expect(examples).toHaveLength(readSeedData().emails.length);
    for (const example of examples) expect(Object.keys(example)).toEqual(['id', 'title', 'text']);
  });

  it('sends unknown text to review, with the flags that code can find', async () => {
    const db = connect(process.env['TEST_DATABASE_URL']);
    const reader = { name: 'fake', provider: sampleProvider(readSeedData().emails) } as const;
    const text = 'Our bank account has changed, please pay to the new account.';
    const visitorId = randomUUID();
    const id = await new Pipeline(db).receive({ poNumber: await app.createPo(), text, receivedAt: DEMO_DATE, visitorId }, reader);
    await db.$disconnect();
    const message = (await app.call('GET', `/messages/${id}`, { visitor: visitorId })).body as Message;
    expect(message).toMatchObject({ status: 'NEEDS_REVIEW', safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'] });
    expect(message.reasons.map(({ code }) => code)).toEqual(['SAFETY_FLAG', 'SAFETY_CHECK_FAILED', 'EXTRACTION_FAILED']);
  });
});
