import 'reflect-metadata';
import { randomInt, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { FakeProvider, type LlmProvider } from '@poguard/llm';
import { expect, inject } from 'vitest';
import { AppModule } from '../src/app.module.ts';
import { connect, type Database } from '../src/database.ts';
import { DEMO_DATE } from '../src/demo-date.ts';
import type { Llm } from '../src/llm/choose-provider.ts';
import type { Settings } from '../src/settings.ts';
import type { Prisma } from '../src/generated/prisma/client.ts';
import { Pipeline } from '../src/messages/pipeline.ts';
import { VISITOR_COOKIE } from '../src/visitor.ts';

// ---------- What the fake LLM answers ----------

/** [value, quote], "unclear", or null when the email does not state it. */
type Field = readonly [string, string] | 'unclear' | null;
const field = (value: Field) => {
  if (value === null) return { status: 'missing', value: null, quote: null };
  if (value === 'unclear') return { status: 'ambiguous', value: null, quote: null };
  return { status: 'found', value: value[0], quote: value[1] };
};

export interface LineFields {
  readonly item: Field;
  readonly qty: Field;
  readonly uom: Field;
  readonly price: Field;
  readonly currency: Field;
  readonly delivery_date: Field;
  readonly substitution?: string;
}
export const rawLine = ({ substitution, ...fields }: LineFields) => ({
  ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, field(value)])),
  substitution: { value: substitution !== undefined, quote: substitution ?? null },
});

export interface Claim {
  readonly scope: 'none' | 'all' | 'listed';
  readonly lines: readonly string[];
  readonly quote: string | null;
}
export const NO_CLAIM: Claim = { scope: 'none', lines: [], quote: null };

export interface Reading {
  readonly po?: Field;
  readonly claim?: Claim;
  readonly lines: readonly LineFields[];
}

export const NO_FLAGS = {
  bank_change: { flag: false, quote: null },
  injection: { flag: false, quote: null },
};

// ---------- The app, on a real database ----------

export interface Answers {
  safety: unknown;
  extraction: unknown;
}

export type Message = Record<string, unknown> & {
  readonly id: string;
  readonly status: string;
  readonly finished: boolean;
  readonly safetyActions: string[];
  readonly reasons: { code: string }[];
  readonly notes: { code: string }[];
  readonly lines: {
    status: string;
    actions: string[];
    engineActions: string[] | null;
    reasons: { code: string }[];
    copiedFields: string[];
    acceptedByPoReference: boolean;
  }[];
};

export class TestApp {
  readonly db: Database;
  readonly provider: FakeProvider;
  readonly #app: NestExpressApplication;
  readonly url: string;
  readonly #answers: Answers;

  private constructor(db: Database, provider: FakeProvider, app: NestExpressApplication, url: string, answers: Answers) {
    this.db = db;
    this.provider = provider;
    this.#app = app;
    this.url = url;
    this.#answers = answers;
  }

  static async start({ llm, ...settings }: Partial<Settings> & { llm?: Partial<Llm> } = {}): Promise<TestApp> {
    const db = connect(inject('databaseUrl'));
    const answers: Answers = { safety: NO_FLAGS, extraction: null };
    const provider = new FakeProvider(({ schemaName }) =>
      schemaName === 'safety_check' ? answers.safety : answers.extraction,
    );
    const app = await NestFactory.create<NestExpressApplication>(
      AppModule.with({
        db,
        // With a live reader, only a text that says "stored" counts as an example.
        llm: { stored: { name: 'fake', provider }, hasStoredReply: (text) => text.includes('stored'), live: null, ...llm },
        settings: { secureCookie: false, proxySecret: null, ipHashKey: randomUUID(), ...settings },
      }),
      { logger: false },
    );
    await app.listen(0, '127.0.0.1');
    return new TestApp(db, provider, app, await app.getUrl(), answers);
  }

  stop = () => this.#app.close();

  /** What the LLM will answer from now on. */
  answer(extraction: unknown, safety: unknown = NO_FLAGS) {
    Object.assign(this.#answers, { extraction, safety });
  }

  /** An email in the shared inbox, as a mail connector would deliver it. */
  async receive(poNumber: string, text: string, provider: LlmProvider = this.provider, name: 'fake' | 'groq' = 'fake') {
    const id = await new Pipeline(this.db).receive({ poNumber, text, receivedAt: DEMO_DATE, visitorId: null }, { name, provider });
    return id as string;
  }

  async call(
    method: 'GET' | 'POST',
    path: string,
    options: { visitor?: string | undefined; body?: unknown; headers?: Record<string, string> } = {},
  ) {
    const response = await fetch(this.url + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...options.headers,
        ...(options.visitor === undefined ? {} : { cookie: `${VISITOR_COOKIE}=${options.visitor}` }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    return { status: response.status, body: (await response.json()) as never, headers: response.headers };
  }

  /** Sends an email the way a visitor does. Every call is a new visitor unless one is given. */
  async submit(poNumber: string, text: string, visitor: string = randomUUID()): Promise<Message> {
    const { status, body } = await this.call('POST', '/messages', { visitor, body: { poNumber, text } });
    expect(status, JSON.stringify(body)).toBe(201);
    return body;
  }

  async ids(filter: string, visitor?: string): Promise<string[]> {
    const { body } = await this.call('GET', `/messages?filter=${filter}`, { visitor });
    return (body as { messages: { id: string }[] }).messages.map(({ id }) => id);
  }

  /** Every test makes its own PO, so tests never see each other's data. */
  async createPo(...lines: PoLineOptions[]): Promise<string> {
    const number = `PO-${randomInt(10_000_000, 99_999_999)}`;
    await this.db.purchaseOrder.create({
      data: {
        number,
        currency: 'INR',
        supplier: { create: { name: `Supplier of ${number}`, priceHold: false } },
        lines: { create: (lines.length === 0 ? [{}] : lines).map((line, index) => ({ ...TAPE, lineNo: index + 1, ...line })) },
      },
    });
    return number;
  }
}

type PoLineOptions = Partial<Prisma.PoLineCreateWithoutPurchaseOrderInput>;

const PLAN = { onHand: '500', dailyUsage: '10', safetyStock: '100', stockAsOf: new Date('2026-12-20') };
export const planning = (changes: Partial<typeof PLAN> = {}) => ({ create: { ...PLAN, ...changes } });

export const TAPE = {
  item: 'tape',
  aliases: ['brown tape'],
  quantity: '300',
  unit: 'EA',
  packSize: '10',
  unitPrice: '40',
  critical: false,
  needDate: new Date('2027-01-08'),
  planning: planning(),
};
export const LABEL = { ...TAPE, item: 'label', aliases: ['label roll'], quantity: '200', unit: 'ROLL', unitPrice: '85' };

/** An email and a reading that are accepted. Each wrong-ACCEPT test changes one thing in them. */
export const GOOD_TEXT = 'tape 300 pcs at rs 40, delivery 8 Jan.';
export const GOOD_LINE: LineFields = {
  item: ['tape', 'tape 300 pcs'],
  qty: ['300', 'tape 300 pcs'],
  uom: ['pcs', 'tape 300 pcs'],
  price: ['40', 'at rs 40'],
  currency: ['rs', 'at rs 40'],
  delivery_date: ['2027-01-08', 'delivery 8 Jan'],
};

export const toExtraction = (number: string, { po, claim = NO_CLAIM, lines }: Reading) => ({
  po_number: field(po === undefined ? [number, number] : po),
  confirms_po_as_is: claim,
  lines: lines.map(rawLine),
});
