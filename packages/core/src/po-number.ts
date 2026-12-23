/** Numbers may have parts, such as "PO-2026-1042" or "PO 1042/2". */
const PARTS = String.raw`\d+(?:[-/]\d+)*`;
/** A dot after "PO" ends the sentence, so "received the PO. 1000 kg" names no PO. "P.O. 1042" does. */
const PO_NUMBER = new RegExp(
  String.raw`\b(?:P\.\s?O\.|P\s?O)\s*(?:no\.?|number)?\s*[-:#]?\s*(${PARTS})`,
  'gi',
);
const NUMBER = new RegExp(PARTS);

/** Every different PO number in the text, written as "PO-1042". */
export function findPoNumbers(text: string): string[] {
  return [...new Set([...text.matchAll(PO_NUMBER)].map((match) => `PO-${match[1]}`))];
}

/** Leaves "po" in place of "PO-1042", so that what is left can be searched for other numbers. */
export function withoutPoNumbers(text: string): string {
  return text.replace(PO_NUMBER, 'po ');
}

/** "PO 1042", "PO1042" and "1042" all become "PO-1042". */
export function normalisePoNumber(written: string): string | null {
  const digits = written.match(NUMBER)?.[0];
  return digits === undefined ? null : `PO-${digits}`;
}
