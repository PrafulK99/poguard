import { readFileSync } from 'node:fs';
import { z } from 'zod';

const decimal = z.string().regex(/^\d+(\.\d+)?$/);
const status = z.enum(['ACCEPTED', 'EXCEPTION', 'NEEDS_REVIEW']);

const supplierSchema = z.strictObject({ name: z.string(), priceHold: z.boolean() });

const purchaseOrderSchema = z.strictObject({
  number: z.string(),
  supplier: z.string(),
  currency: z.string(),
  lines: z.array(
    z.strictObject({
      item: z.string(),
      aliases: z.array(z.string()),
      quantity: decimal,
      unit: z.string(),
      packSize: decimal,
      unitPrice: decimal,
      critical: z.boolean(),
      needDate: z.iso.date(),
      planning: z.strictObject({ onHand: decimal, dailyUsage: decimal, safetyStock: decimal, stockAsOf: z.iso.date() }),
    }),
  ),
});

/** A stated value and the words it came from. A field that is left out was not stated. */
const stated = z.tuple([z.string(), z.string()]).optional();
const toField = (field: z.output<typeof stated>) =>
  field === undefined
    ? { status: 'missing', value: null, quote: null }
    : { status: 'found', value: field[0], quote: field[1] };

const extractionSchema = z
  .strictObject({
    po_number: stated,
    confirms: z
      .strictObject({ scope: z.enum(['all', 'listed']), lines: z.array(z.string()), quote: z.string() })
      .optional(),
    lines: z.array(
      z.strictObject({
        item: stated,
        qty: stated,
        uom: stated,
        price: stated,
        currency: stated,
        delivery_date: stated,
        substitution: z.string().optional(),
      }),
    ),
  })
  // Written out in full, as the LLM would send it.
  .transform(({ po_number, confirms, lines }) => ({
    po_number: toField(po_number),
    confirms_po_as_is: confirms ?? { scope: 'none', lines: [], quote: null },
    lines: lines.map(({ substitution, ...line }) => ({
      item: toField(line.item),
      qty: toField(line.qty),
      uom: toField(line.uom),
      price: toField(line.price),
      currency: toField(line.currency),
      delivery_date: toField(line.delivery_date),
      substitution: { value: substitution !== undefined, quote: substitution ?? null },
    })),
  }));

const flagQuote = z
  .string()
  .optional()
  .transform((quote) => ({ flag: quote !== undefined, quote: quote ?? null }));

const emailSchema = z.strictObject({
  id: z.string(),
  /** What the visitor sees in the list of examples. */
  title: z.string(),
  poNumber: z.string(),
  receivedAt: z.iso.date(),
  text: z.string(),
  replies: z.strictObject({
    safety: z.strictObject({ bank_change: flagQuote, injection: flagQuote }),
    extraction: extractionSchema,
  }),
  /** What the pipeline must decide. The tests check every seed email against it. */
  expected: z.strictObject({ status, lines: z.array(z.array(z.string())) }),
});

export type SeedEmail = z.output<typeof emailSchema>;

const FOLDER = new URL('../../../../data/seed/', import.meta.url);
const read = <T>(file: string, schema: z.ZodType<T>): T =>
  schema.parse(JSON.parse(readFileSync(new URL(file, FOLDER), 'utf8')));

export const readSeedData = () => ({
  suppliers: read('suppliers.json', z.array(supplierSchema)),
  purchaseOrders: read('purchase-orders.json', z.array(purchaseOrderSchema)),
  emails: read('emails.json', z.array(emailSchema)),
});
