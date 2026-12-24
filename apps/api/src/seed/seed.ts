import type { Database } from '../database.ts';
import { sampleProvider } from '../llm/sample-provider.ts';
import { Pipeline } from '../messages/pipeline.ts';
import { readSeedData } from './seed-data.ts';

/** Adds what is missing and changes nothing that is there, so it is safe to run twice. */
export async function seed(db: Database): Promise<{ purchaseOrders: number; emails: number }> {
  const { suppliers, purchaseOrders, emails } = readSeedData();
  for (const supplier of suppliers) {
    await db.supplier.upsert({ where: { name: supplier.name }, update: {}, create: supplier });
  }
  for (const { supplier, lines, ...order } of purchaseOrders) {
    await db.purchaseOrder.upsert({
      where: { number: order.number },
      update: {},
      create: {
        ...order,
        supplier: { connect: { name: supplier } },
        lines: {
          create: lines.map(({ planning, needDate, ...line }, index) => ({
            ...line,
            lineNo: index + 1,
            needDate: new Date(needDate),
            planning: { create: { ...planning, stockAsOf: new Date(planning.stockAsOf) } },
          })),
        },
      },
    });
  }

  // Always the stored replies, whatever LLM the API uses. The same pipeline as a live email, one at a time, because the order of replies matters.
  const pipeline = new Pipeline(db);
  const reader = { name: 'fake', provider: sampleProvider(emails) } as const;
  let added = 0;
  for (const { id, poNumber, text, receivedAt } of emails) {
    if ((await db.supplierMessage.count({ where: { sampleId: id } })) > 0) continue;
    const messageId = await pipeline.receive({ poNumber, text, receivedAt, visitorId: null, sampleId: id }, reader);
    if (messageId === null) throw new Error(`Seed email ${id} names an unknown PO, ${poNumber}`);
    added += 1;
  }
  return { purchaseOrders: purchaseOrders.length, emails: added };
}
