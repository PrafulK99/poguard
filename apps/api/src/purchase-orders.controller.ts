import { Controller, Get, Inject } from '@nestjs/common';
import type { SamplePurchaseOrders } from './contract.ts';
import { toIsoDate, type Database } from './database.ts';
import { DEMO_DATE } from './demo-date.ts';
import { LIMITS } from './limits.ts';
import type { Llm } from './llm/choose-provider.ts';
import { readSeedData } from './seed/seed-data.ts';
import { DATABASE, LLM } from './tokens.ts';

/** The POs a visitor can try an email on, each with its example emails. */
@Controller('purchase-orders')
export class PurchaseOrdersController {
  readonly #db: Database;
  readonly #llm: Llm;
  readonly #emails = readSeedData().emails;

  constructor(@Inject(DATABASE) db: Database, @Inject(LLM) llm: Llm) {
    this.#db = db;
    this.#llm = llm;
  }

  @Get()
  async list(): Promise<SamplePurchaseOrders> {
    const rows = await this.#db.purchaseOrder.findMany({
      where: { number: { in: this.#emails.map(({ poNumber }) => poNumber) } },
      orderBy: { number: 'asc' },
      include: { supplier: true, lines: { orderBy: { lineNo: 'asc' } } },
    });
    return {
      demoDate: DEMO_DATE,
      liveLlm: this.#llm.live !== null,
      liveTriesPerVisitor: LIMITS.live.visitor,
      purchaseOrders: rows.map(({ number, supplier, currency, lines }) => ({
        number,
        supplier: supplier.name,
        currency,
        lines: lines.map(({ lineNo, item, quantity, unit, unitPrice, needDate }) => ({
          lineNo,
          item,
          quantity: quantity.toFixed(),
          unit,
          unitPrice: unitPrice.toFixed(),
          needDate: toIsoDate(needDate),
        })),
        // Never the stored replies or the expected results.
        examples: this.#emails
          .filter(({ poNumber }) => poNumber === number)
          .map(({ id, title, text }) => ({ id, title, text })),
      })),
    };
  }
}
