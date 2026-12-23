import { z } from 'zod';
import { Dec } from './decimal.ts';

/**
 * Money and quantities arrive as strings such as "6.75". JavaScript numbers are
 * rejected so that a value already damaged by floating point cannot get in.
 */
const decimalString = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,10})?$/, 'must be a plain, non-negative decimal string such as "6.75"')
  .transform((text) => new Dec(text));

const positiveDecimal = decimalString.refine((value) => value.gt(0), 'must be greater than zero');

const code = z.string().regex(/\S/, 'must not be blank');

export const purchaseOrderLineSchema = z.strictObject({
  item: code,
  quantity: positiveDecimal,
  unit: code,
  packSize: positiveDecimal,
  unitPrice: positiveDecimal,
  critical: z.boolean(),
  supplierPriceHold: z.boolean(),
});

export const confirmationLineSchema = z.strictObject({
  item: code,
  quantity: positiveDecimal,
  unit: code,
  unitPrice: decimalString,
  /** True when the confirmed currency is not the PO currency (docs/DECISIONS.md D6). */
  currencyDiffers: z.boolean().default(false),
  delivery: z.enum(['early', 'on_time', 'late']),
});

export const planningSchema = z.strictObject({
  coverStaysAboveSafetyStockIfLate: z.boolean(),
});

/** One PO line and the supplier's confirmation of it. */
export const lineInputSchema = z.strictObject({
  po: purchaseOrderLineSchema,
  confirmation: confirmationLineSchema,
  planning: planningSchema,
});

/** What callers pass in: decimals are strings. */
export type LineInput = z.input<typeof lineInputSchema>;
/** What the rules work on: decimals are parsed. */
export type ParsedLine = z.output<typeof lineInputSchema>;
export type Delivery = ParsedLine['confirmation']['delivery'];
