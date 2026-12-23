import { findPoNumbers } from '../po-number.ts';
import { startsWithMeasure } from '../units.ts';

/** "order no. 4471", "ref: SO-4471" or "#4471". Three digits or more, so "order 10 Jan" is not one. */
const ORDER_NUMBER =
  /(?:\b(?:(?:purchase\s+)?order|p\.?\s?o|ref(?:erence)?)\b\s*(?:(?:ref(?:erence)?|nos?|number|num|id)\b\.?\s*)*(?:is\s+)?[:#-]*\s*|#\s*)[a-z]{0,6}[-/]?\d{3,}[\d,/-]*/gi;

/**
 * True when the email may name an order. The LLM can miss a PO number, and the chosen PO must not
 * be used in its place. "Order 1000 kg" is a quantity, not an order number.
 */
export function mayNameOrder(text: string): boolean {
  return (
    findPoNumbers(text).length > 0 ||
    [...text.matchAll(ORDER_NUMBER)].some((match) => !startsWithMeasure(text.slice(match.index + match[0].length)))
  );
}
