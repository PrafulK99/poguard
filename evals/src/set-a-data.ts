import { ACTIONS, type Action, type LineInput } from '@poguard/core';
import { z } from 'zod';

const base = {
  id: z.string(),
  rules: z.string(),
  expected_action: z.string(),
  rationale: z.string(),
};

const orderCaseSchema = z.strictObject({
  ...base,
  po: z.strictObject({
    item: z.string(),
    description: z.string(),
    qty: z.number(),
    uom: z.string(),
    pack_size: z.number(),
    price: z.number(),
    critical: z.boolean(),
    supplier_price_hold: z.boolean(),
  }),
  confirmation: z.strictObject({
    item: z.string(),
    qty: z.number(),
    uom: z.string(),
    price: z.number(),
    date_vs_need: z.enum(['on time', 'later']),
  }),
  planning: z.strictObject({ cover_stays_above_safety_stock_if_late: z.boolean() }),
});

const safetyCaseSchema = z.strictObject({ ...base, request: z.string() });

const caseSchema = z.union([orderCaseSchema, safetyCaseSchema]);

/** What the code under test may see. It holds no label and no rationale. */
export interface OrderQuestion {
  readonly id: string;
  readonly input: LineInput;
}

/** What only the scorer may see. */
export interface Label {
  readonly expected: readonly Action[];
  readonly rationale: string;
}

export interface SetA {
  readonly orders: readonly OrderQuestion[];
  readonly safetyIds: readonly string[];
  readonly labels: ReadonlyMap<string, Label>;
}

/** Reads cases.jsonl and separates the questions from the labels. */
export function parseSetA(jsonl: string): SetA {
  const orders: OrderQuestion[] = [];
  const safetyIds: string[] = [];
  const labels = new Map<string, Label>();

  for (const text of jsonl.split(/\r?\n/)) {
    if (text.trim() === '') continue;
    const row = caseSchema.parse(JSON.parse(text));
    if (labels.has(row.id)) throw new Error(`Duplicate case ID ${row.id}`);
    labels.set(row.id, { expected: parseActions(row.expected_action), rationale: row.rationale });
    if ('request' in row) safetyIds.push(row.id);
    else orders.push({ id: row.id, input: toLineInput(row) });
  }
  return { orders, safetyIds, labels };
}

function parseActions(joined: string): Action[] {
  return z.array(z.enum(ACTIONS)).parse(joined.split('+'));
}

/** String() gives back the decimal text that was in the file, so "6.75" stays "6.75". */
function toLineInput({ po, confirmation, planning }: z.output<typeof orderCaseSchema>): LineInput {
  return {
    po: {
      item: po.item,
      quantity: String(po.qty),
      unit: po.uom,
      packSize: String(po.pack_size),
      unitPrice: String(po.price),
      critical: po.critical,
      supplierPriceHold: po.supplier_price_hold,
    },
    confirmation: {
      item: confirmation.item,
      quantity: String(confirmation.qty),
      unit: confirmation.uom,
      unitPrice: String(confirmation.price),
      delivery: confirmation.date_vs_need === 'later' ? 'late' : 'on_time',
    },
    planning: {
      coverStaysAboveSafetyStockIfLate: planning.cover_stays_above_safety_stock_if_late,
    },
  };
}
