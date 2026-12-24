import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteExpiredVisitorData } from '../src/cleanup.ts';
import { DEMO_DATE } from '../src/demo-date.ts';
import type { Prisma } from '../src/generated/prisma/client.ts';
import { TestApp } from './harness.ts';

let app: TestApp;
beforeAll(async () => {
  app = await TestApp.start();
});
afterAll(() => app.stop());

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);
const OLD = DAY + MINUTE;
const RECENT = DAY - MINUTE;

/** A finished message with its whole log, saved at a chosen moment. */
async function save(visitorId: string | null, age: number): Promise<string> {
  const number = await app.createPo();
  const { id: purchaseOrderId } = await app.db.purchaseOrder.findUniqueOrThrow({ where: { number } });
  const { id } = await app.db.supplierMessage.create({
    data: {
      purchaseOrderId,
      visitorId,
      text: 'private words',
      receivedAt: new Date(DEMO_DATE),
      createdAt: ago(age),
      extraction: {
        create: {
          status: 'ok',
          safety: { evidence: [], llm: { status: 'ok' } },
          llmCalls: [],
          extractionModel: 'x',
          extractionPrompt: 'x',
          safetyModel: 'x',
          safetyPrompt: 'x',
          provider: 'fake',
        },
      },
      decision: {
        create: {
          status: 'NEEDS_REVIEW',
          safetyActions: [],
          reasons: [],
          unmatched: [],
          rulesVersion: 'x',
          poSnapshot: {},
          latencyMs: 0,
          lines: {
            create: { lineNo: 1, item: 'x', status: 'NEEDS_REVIEW', reasons: [], acceptedByPoReference: false, detail: {}, actions: [], copiedFields: [] },
          },
        },
      },
    } satisfies Prisma.SupplierMessageUncheckedCreateInput,
  });
  return id;
}

const review = (messageId: string, visitorId: string, age: number) =>
  app.db.humanReview.create({ data: { messageId, visitorId, kind: 'APPROVE', outcome: [], createdAt: ago(age) } });

/** Rows left in every log table, in the order message, extraction, decision, lines, reviews. */
const left = async (messageId: string) =>
  Promise.all([
    app.db.supplierMessage.count({ where: { id: messageId } }),
    app.db.extraction.count({ where: { messageId } }),
    app.db.decision.count({ where: { messageId } }),
    app.db.decisionLine.count({ where: { messageId } }),
    app.db.humanReview.count({ where: { messageId } }),
  ]);

describe('the cleanup', () => {
  it('deletes visitor data older than 24 hours, and nothing else', async () => {
    const visitor = randomUUID();
    const [oldTry, recentTry, sample] = await Promise.all([save(visitor, OLD), save(visitor, RECENT), save(null, 30 * DAY)]);
    // An old try goes with everything on it, even a new review.
    await review(oldTry, visitor, MINUTE);
    await review(recentTry, visitor, MINUTE);
    await review(sample, visitor, OLD);
    await review(sample, randomUUID(), RECENT);

    expect(await deleteExpiredVisitorData(app.db)).toEqual({ messages: 1, reviews: 2 });
    expect(await left(oldTry)).toEqual([0, 0, 0, 0, 0]);
    expect(await left(recentTry)).toEqual([1, 1, 1, 1, 1]);
    expect(await left(sample)).toEqual([1, 1, 1, 1, 1]);
    expect(await deleteExpiredVisitorData(app.db)).toEqual({ messages: 0, reviews: 0 });
  });

  it('also deletes an old try that never got a decision', async () => {
    const number = await app.createPo();
    const { id: purchaseOrderId } = await app.db.purchaseOrder.findUniqueOrThrow({ where: { number } });
    const { id } = await app.db.supplierMessage.create({
      data: { purchaseOrderId, visitorId: randomUUID(), text: 'x', receivedAt: new Date(DEMO_DATE), createdAt: ago(OLD) },
    });
    await deleteExpiredVisitorData(app.db);
    expect(await left(id)).toEqual([0, 0, 0, 0, 0]);
  });

  it('gives a visitor whose review arrives too late a clear answer', async () => {
    const visitor = randomUUID();
    const id = await save(visitor, OLD);
    await deleteExpiredVisitorData(app.db);
    const body = { kind: 'OVERRIDE', reason: 'x', lines: [{ lineNo: 1, actions: ['ACCEPT'] }] };
    expect((await app.call('POST', `/messages/${id}/review`, { visitor, body })).status).toBe(404);
  });
});

describe('before a late cleanup runs', () => {
  const cleanupStatus = async () => ((await app.call('GET', '/status')).body as { cleanup: string }).cleanup;

  it('already hides visitor data older than 24 hours', async () => {
    const visitor = randomUUID();
    const [oldTry, recentTry] = [await save(visitor, OLD), await save(visitor, RECENT)];
    const all = ((await app.call('GET', '/messages', { visitor })).body as { messages: { id: string }[] }).messages.map(({ id }) => id);
    expect(all).toContain(recentTry);
    expect(all).not.toContain(oldTry);
    expect((await app.call('GET', `/messages/${oldTry}`, { visitor })).status).toBe(404);
  });

  it('hides an old review of a sample, and a new one can take its place', async () => {
    const visitor = randomUUID();
    const sample = await save(null, 30 * DAY);
    await review(sample, visitor, OLD);
    expect(await app.ids('done', visitor)).not.toContain(sample);
    expect(await app.ids('needs_you', visitor)).toContain(sample);
    const body = { kind: 'OVERRIDE', reason: 'again', lines: [{ lineNo: 1, actions: ['ACCEPT'] }] };
    const path = `/messages/${sample}/review`;
    expect(await app.call('POST', path, { visitor, body })).toMatchObject({ status: 200, body: { review: { reason: 'again' } } });
    expect((await app.call('POST', path, { visitor, body })).status).toBe(409);
  });

  it('says so once visitor data is hours too old', async () => {
    await deleteExpiredVisitorData(app.db);
    expect(await cleanupStatus()).toBe('ok');
    await save(randomUUID(), DAY + 60 * MINUTE);
    expect(await cleanupStatus()).toBe('ok');
    await save(randomUUID(), DAY + 121 * MINUTE);
    expect(await cleanupStatus()).toBe('late');
    await deleteExpiredVisitorData(app.db);
    expect(await cleanupStatus()).toBe('ok');
  });
});

describe('the database, even when a script turns the cleanup setting on', () => {
  const TABLES = ['human_reviews', 'decision_lines', 'decisions', 'extractions', 'supplier_messages'];
  const deleteFrom = (table: string, messageId: string, cleanup: boolean) =>
    app.db.$transaction([
      app.db.$executeRawUnsafe(`SELECT set_config('poguard.cleanup', '${cleanup ? 'on' : 'off'}', true)`),
      app.db.$executeRawUnsafe(`DELETE FROM ${table} WHERE ${table === 'supplier_messages' ? 'id' : 'message_id'} = '${messageId}'`),
    ]);

  it.each(TABLES)('keeps the log of shared samples and recent tries: %s', async (table) => {
    const visitor = randomUUID();
    for (const messageId of [await save(null, 30 * DAY), await save(visitor, RECENT)]) {
      await review(messageId, visitor, MINUTE);
      await expect(deleteFrom(table, messageId, true)).rejects.toThrow(/not expired visitor data/);
      expect(await left(messageId)).toEqual([1, 1, 1, 1, 1]);
    }
  });

  it.each(TABLES)('refuses a direct delete of expired visitor data: %s', async (table) => {
    const visitor = randomUUID();
    const messageId = await save(visitor, OLD);
    await review(messageId, visitor, OLD);
    await expect(deleteFrom(table, messageId, false)).rejects.toThrow(/append-only/);
  });

  it('turns the setting off again after a cleanup, inside the same transaction', async () => {
    const sample = await save(null, OLD);
    await review(sample, randomUUID(), RECENT);
    await expect(
      app.db.$transaction([
        app.db.$queryRaw`SELECT messages FROM delete_expired_visitor_data()`,
        app.db.$executeRawUnsafe(`DELETE FROM human_reviews WHERE message_id = '${sample}'`),
      ]),
    ).rejects.toThrow(/append-only/);
  });
});
