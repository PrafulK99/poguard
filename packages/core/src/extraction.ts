import { z } from 'zod';
import { currencyAppears, normaliseCurrency } from './currencies.ts';
import { resolveDate, withoutDates } from './dates.ts';
import {
  numberAppears,
  placesOfQuote,
  quoteAppears,
  referenceAppears,
  wordsAppear,
} from './email-text.ts';
import { findPoNumbers, normalisePoNumber, withoutPoNumbers } from './po-number.ts';
import { findUnaccounted } from './stated-numbers.ts';
import { ASSUMED_COUNT_UNIT, findUnitWord, findUnitWordBeside, normaliseUnit } from './units.ts';

export interface SupplierEmail {
  readonly text: string;
  /** YYYY-MM-DD. Used to work out the year of a date such as "10 Jan". */
  readonly receivedAt: string;
}

// ---------- What the LLM returns ----------

const rawFieldSchema = z.strictObject({
  status: z.enum(['found', 'missing', 'ambiguous']),
  value: z.string().nullable(),
  quote: z.string().nullable(),
});

const rawConfirmsSchema = z.strictObject({
  scope: z.enum(['none', 'all', 'listed']),
  lines: z.array(z.string()),
  quote: z.string().nullable(),
});

const rawLineSchema = z.strictObject({
  item: rawFieldSchema,
  qty: rawFieldSchema,
  uom: rawFieldSchema,
  price: rawFieldSchema,
  currency: rawFieldSchema,
  delivery_date: rawFieldSchema,
  substitution: z.strictObject({ value: z.boolean(), quote: z.string().nullable() }),
});

const rawShape = z.strictObject({
  po_number: rawFieldSchema,
  confirms_po_as_is: rawConfirmsSchema,
  lines: z.array(rawLineSchema),
});

/** JSON Schema cannot say that scope and lines must agree, so Zod checks that part. */
export const rawExtractionSchema = rawShape.refine(
  ({ confirms_po_as_is: { scope, lines } }) => (scope === 'listed') === lines.length > 0,
  { path: ['confirms_po_as_is', 'lines'], message: 'must have entries only when scope is "listed"' },
);

export const rawExtractionJsonSchema = z.toJSONSchema(rawShape);

export type RawExtraction = z.output<typeof rawExtractionSchema>;
type RawField = z.output<typeof rawFieldSchema>;

// ---------- What the app uses, after code has checked it ----------

export type CheckedField<T = string> =
  | {
      readonly status: 'found';
      readonly value: T;
      readonly quote: string | null;
      /** True when code supplied the value because the email did not state it. */
      readonly assumed?: true;
    }
  | { readonly status: 'missing'; readonly value: null; readonly quote: null }
  | {
      readonly status: 'ambiguous';
      readonly value: null;
      readonly quote: string | null;
      readonly problem: string;
    };

export interface CheckedLine {
  readonly item: CheckedField;
  readonly qty: CheckedField;
  readonly uom: CheckedField;
  readonly price: CheckedField;
  readonly currency: CheckedField;
  readonly delivery_date: CheckedField;
  readonly substitution: CheckedField<boolean>;
}

export interface CheckedConfirms {
  readonly scope: 'none' | 'all' | 'listed';
  /** References as the email writes them, such as "1" or "carton". */
  readonly lines: readonly string[];
  readonly quote: string | null;
  /** Set when a claim was rejected. The scope is then "none" and the order needs review. */
  readonly problem?: string;
  /** Set with `problem`. The app must set NEEDS_REVIEW, even if every line has its own values. */
  readonly needsReview?: true;
}

export interface CheckedExtraction {
  readonly po_number: CheckedField;
  readonly confirms_po_as_is: CheckedConfirms;
  readonly lines: readonly CheckedLine[];
}

const MISSING = { status: 'missing', value: null, quote: null } as const;

const ambiguous = (quote: string | null, problem: string) =>
  ({ status: 'ambiguous', value: null, quote, problem }) as const;

/** Trusts nothing the LLM says until the email backs it up. */
export function checkExtraction(raw: RawExtraction, email: SupplierEmail): CheckedExtraction {
  const lines = raw.lines.map((line) => checkLine(line, email)).filter(hasStatedDetails);
  return {
    po_number: checkPoNumber(raw.po_number, email),
    confirms_po_as_is: checkConfirms(raw.confirms_po_as_is, email, lines),
    lines,
  };
}

/** Runs `read` only when the quote is real. `read` returns null when the quote does not back the value. */
function checkField(
  field: RawField,
  email: SupplierEmail,
  problem: string,
  read: (value: string, quote: string) => string | null,
): CheckedField {
  if (field.status === 'missing') return MISSING;
  if (field.status === 'ambiguous') return ambiguous(field.quote, 'The email is not clear');
  if (field.value === null || field.value.trim() === '') {
    return ambiguous(field.quote, 'Marked as found, but no value was given');
  }
  if (field.quote === null || !quoteAppears(email.text, field.quote)) {
    return ambiguous(field.quote, 'The quote is not in the email');
  }
  const value = read(field.value.trim(), field.quote);
  return value === null
    ? ambiguous(field.quote, problem)
    : { status: 'found', value, quote: field.quote };
}

function checkPoNumber(field: RawField, email: SupplierEmail): CheckedField {
  const inEmail = findPoNumbers(email.text);
  if (inEmail.length > 1) {
    return ambiguous(field.quote, `The email names several POs: ${inEmail.join(', ')}`);
  }
  return checkField(field, email, 'The quote does not contain this PO number', (value, quote) => {
    const poNumber = normalisePoNumber(value);
    if (poNumber === null) return null;
    // Some emails give only the digits, so a bare "1042" in the quote is enough.
    const stated =
      findPoNumbers(quote).includes(poNumber) || referenceAppears(quote, poNumber.slice(3));
    return stated ? poNumber : null;
  });
}

function checkLine(line: RawExtraction['lines'][number], email: SupplierEmail): CheckedLine {
  const qty = checkNumber(line.qty, email);
  return {
    item: checkField(line.item, email, 'The quote does not name this item', (value, quote) =>
      wordsAppear(quote, value) ? value : null,
    ),
    qty,
    uom: checkUnit(line, qty, email),
    price: checkNumber(line.price, email),
    currency: checkField(line.currency, email, 'The quote does not name this currency', (value, quote) => {
      const code = normaliseCurrency(value);
      return code !== null && currencyAppears(quote, code) ? code : null;
    }),
    delivery_date: checkField(line.delivery_date, email, 'The quote does not contain this date', (value, quote) =>
      resolveDate(value, quote, email.receivedAt),
    ),
    substitution: checkSubstitution(line.substitution, email),
  };
}

function checkNumber(field: RawField, email: SupplierEmail): CheckedField {
  return checkField(field, email, 'The quote does not contain this number', (value, quote) =>
    /^\d{1,15}(\.\d{1,10})?$/.test(value) && numberAppears(quote, value) ? value : null,
  );
}

function checkUnit(
  { uom: field, item }: RawExtraction['lines'][number],
  qty: CheckedField,
  email: SupplierEmail,
): CheckedField {
  if (field.status === 'missing' && qty.status === 'found') {
    // The LLM can miss the unit in "200 label rolls". Assuming EA there could accept 200 of the wrong thing.
    const unitWord = findUnitWordBeside(email.text, qty.value) ?? findUnitWord(item.value ?? '');
    if (unitWord !== null) return ambiguous(qty.quote, `"${unitWord}" may be the unit`);
    // A plain count such as "tape 300" means EA, but it stays marked as assumed (DECISIONS D15).
    return { status: 'found', value: ASSUMED_COUNT_UNIT, quote: qty.quote, assumed: true };
  }
  return checkField(field, email, 'The unit is not known, or is not in the quote', (value, quote) =>
    wordsAppear(quote, value) ? normaliseUnit(value) : null,
  );
}

/** An unproven substitution is never dropped, because dropping it could accept the wrong item. */
function checkSubstitution(
  { value, quote }: RawExtraction['lines'][number]['substitution'],
  email: SupplierEmail,
): CheckedField<boolean> {
  if (!value) return { status: 'found', value: false, quote: null };
  return quote !== null && quoteAppears(email.text, quote)
    ? { status: 'found', value: true, quote }
    : ambiguous(quote, 'The quote is not in the email');
}

/** A line with no details adds nothing, and must not look like a confirmation. */
function hasStatedDetails(line: CheckedLine): boolean {
  const details = [line.qty, line.uom, line.price, line.currency, line.delivery_date];
  return (
    details.some((field) => field.status !== 'missing') ||
    line.substitution.status !== 'found' ||
    line.substitution.value
  );
}

const EXCLUSION = /\b(?:except|excluding|exclude|other than|apart from|barring)\b/i;

/**
 * Words that point to an earlier order. The supplier may remember other terms than this PO has.
 * "pehle" alone is not enough, because "5 Jan se pehle" means "before 5 Jan".
 */
const EARLIER_ORDER = new RegExp(
  [
    String.raw`\b(?:last|previous|prior|earlier|past|old|purana|purane|pichl[aei])\s+(?:purchase\s+)?(?:time|orders?|pos?|p\.o\.|supply|supplies|deliver(?:y|ies)|baar|bar)(?![a-z])`,
    String.raw`\b(?:as|like|same)\s+(?:before|earlier|previously|usual|always|last)\b`,
    String.raw`\bp(?:[ea]he?|he?)le\s+(?:hi\s+)?(?:jais[aei]|wais[aei]|wal[aei]|ki tarah)\b`,
    String.raw`\bhamesha\s+(?:jais[aei]|ki tarah)\b`,
  ].join('|'),
);

const WHOLE_ORDER =
  /(?<!\b(?:of|at|after)\s+)\ball\b(?!\s+(?:the\s+best\b|(?:the\s+)?\d))|\beverything\b|\bsab(?:hi)?\b|\bas per (?:(?:the|your|our)\s+)?(?:po|p\.o\.|purchase order|order)(?![a-z])/;
const NUMBER = /\d|\b(?:hundred|thousand|lakh|sau|haza+r)\b/;

/** Drops the numbers that are not a quantity or a price: PO numbers, dates, "3 items" and line references. */
function withoutOtherNumbers(text: string, references: readonly string[]): string {
  const rest = withoutDates(withoutPoNumbers(text)).replace(/\b\d{1,2}\s+(?=(?:line\s+)?(?:items?|lines?)\b)/g, ' ');
  return references
    .filter((reference) => /^\d+$/.test(reference))
    .reduce((left, reference) => left.replace(new RegExp(`\\b${reference}\\b`, 'g'), ' '), rest);
}

function checkConfirms(
  { scope, lines, quote }: RawExtraction['confirms_po_as_is'],
  email: SupplierEmail,
  extracted: readonly CheckedLine[],
): CheckedConfirms {
  if (scope === 'none') return { scope, lines: [], quote: null };
  const reject = (problem: string): CheckedConfirms => ({
    scope: 'none',
    lines: [],
    quote,
    problem,
    needsReview: true,
  });

  if (quote === null || !quoteAppears(email.text, quote)) return reject('The quote is not in the email');
  const places = placesOfQuote(email.text, quote);
  if (places.some(({ sentence }) => EARLIER_ORDER.test(sentence))) {
    return reject('It refers to an earlier order, not to this PO');
  }
  // "We confirm the order for 1000 kg at 150" confirms those terms only, not every line of the PO.
  const confirmsOnlyItsOwnTerms = places.some(
    ({ sentence, line }) =>
      NUMBER.test(withoutOtherNumbers(sentence, lines)) &&
      !WHOLE_ORDER.test(withoutOtherNumbers(line, [])),
  );
  if (confirmsOnlyItsOwnTerms) return reject('It confirms only the terms it states');
  if (scope === 'all' && EXCLUSION.test(email.text)) {
    return reject('The email makes an exception, so "all" could accept a line it leaves out');
  }
  const unquoted = lines.filter((reference) => !referenceAppears(quote, reference));
  if (unquoted.length > 0) return reject(`Not named in the quote: ${unquoted.join(', ')}`);
  // A change the LLM missed would be filled in from the PO, and could be accepted (DECISIONS E21, E22).
  const valuesOf = (fields: readonly CheckedField[]) =>
    fields.flatMap((field) => (field.status === 'found' ? [field.value] : []));
  const unaccounted = findUnaccounted(email.text, email.receivedAt, {
    numbers: valuesOf(extracted.flatMap(({ qty, price }) => [qty, price])),
    dates: valuesOf(extracted.map((line) => line.delivery_date)),
  });
  if (unaccounted.length > 0) {
    return reject(`No line accounts for this quantity, price or date: ${unaccounted.join(', ')}`);
  }
  return { scope, lines, quote };
}
