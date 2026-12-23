import type { CheckedExtraction, CheckedLine } from '../extraction.ts';
import { normaliseText } from '../email-text.ts';
import type { EmailReasonCode, PurchaseOrder, PurchaseOrderLine, ReviewReason } from './types.ts';

/** "partial" names, such as "turmeric" for "turmeric powder", may be another item, so they need review. */
type Match = { readonly line: PurchaseOrderLine; readonly kind: 'exact' | 'partial' } | null;

export interface MatchedLine {
  readonly po: PurchaseOrderLine;
  /** What the email said about this line. More than one means a split delivery. */
  readonly extracted: readonly CheckedLine[];
  readonly partialName: boolean;
  /** True when "as per PO" covers this line. */
  readonly covered: boolean;
}

export interface MatchResult {
  readonly lines: readonly MatchedLine[];
  readonly unmatched: readonly CheckedLine[];
  readonly reasons: readonly ReviewReason<EmailReasonCode>[];
}

/** Matches what the email says to the PO. The LLM never does this. */
export function matchLines(po: PurchaseOrder, extraction: CheckedExtraction): MatchResult {
  const reasons: ReviewReason<EmailReasonCode>[] = [];
  const unmatched: CheckedLine[] = [];
  const extracted = new Map<PurchaseOrderLine, CheckedLine[]>();
  const partial = new Set<PurchaseOrderLine>();

  for (const line of extraction.lines) {
    const isSubstitute = line.substitution.value === true;
    const match = isSubstitute ? findReplacedLine(po, line) : findLine(po, line.item.value);
    if (match === null) {
      unmatched.push(line);
      reasons.push(
        isSubstitute
          ? {
              code: 'SUBSTITUTION_NOT_PLACED',
              message: `The supplier offers ${name(line)} instead of another item, but it is not clear which PO line it replaces.`,
            }
          : { code: 'ITEM_NOT_MATCHED', message: `${name(line)} does not match exactly one PO line.` },
      );
      continue;
    }
    extracted.set(match.line, [...(extracted.get(match.line) ?? []), line]);
    if (match.kind === 'partial' && !isSubstitute) partial.add(match.line);
  }

  const claim = extraction.confirms_po_as_is;
  // A rejected claim copies nothing, whatever scope comes with it.
  const isRejected = claim.needsReview === true || claim.problem !== undefined;
  const covered = new Set<PurchaseOrderLine>(claim.scope === 'all' && !isRejected ? po.lines : []);
  if (claim.scope === 'listed' && !isRejected) {
    for (const reference of claim.lines) {
      const match = findLine(po, reference);
      if (match === null) {
        reasons.push({
          code: 'LISTED_LINE_NOT_MATCHED',
          message: `The supplier confirms "${reference}" as per PO, but it does not match exactly one PO line.`,
        });
        continue;
      }
      covered.add(match.line);
      if (match.kind === 'partial') partial.add(match.line);
    }
  }

  return {
    lines: po.lines.map((line) => ({
      po: line,
      extracted: extracted.get(line) ?? [],
      partialName: partial.has(line),
      covered: covered.has(line),
    })),
    unmatched,
    reasons,
  };
}

const name = (line: CheckedLine) => (line.item.value === null ? 'An unnamed item' : `"${line.item.value}"`);

/** A line number, an exact name or an alias. Failing that, a name that shares all its words with one line. */
function findLine(po: PurchaseOrder, written: string | null): Match {
  if (written === null) return null;
  const lineNo = normaliseText(written).match(/^(?:(?:line|item)\s*(?:no\.?|number|#)?\s*)?(\d{1,3})$/)?.[1];
  if (lineNo !== undefined) return only(po.lines.filter((line) => line.lineNo === Number(lineNo)), 'exact');

  const wanted = words(written);
  if (wanted.length === 0) return null;
  const exact = po.lines.filter((line) => namesOf(line).some((known) => known.join(' ') === wanted.join(' ')));
  if (exact.length > 0) return only(exact, 'exact');
  return only(
    po.lines.filter((line) => namesOf(line).some((known) => contains(known, wanted) || contains(wanted, known))),
    'partial',
  );
}

/** Finds the ordered item in the substitute's name or in the words that offer it. */
function findReplacedLine(po: PurchaseOrder, line: CheckedLine): Match {
  if (po.lines.length === 1) return only(po.lines, 'exact');
  const quoted = words(line.substitution.quote ?? '');
  const byQuote = po.lines.filter((poLine) => namesOf(poLine).some((known) => contains(quoted, known)));
  if (byQuote.length > 0) return only(byQuote, 'exact');
  return findLine(po, line.item.value);
}

const only = (lines: readonly PurchaseOrderLine[], kind: 'exact' | 'partial'): Match =>
  lines.length === 1 && lines[0] ? { line: lines[0], kind } : null;

const namesOf = (line: PurchaseOrderLine) => [line.item, ...line.aliases].map(words).filter((known) => known.length > 0);

const contains = (all: readonly string[], some: readonly string[]) =>
  some.length > 0 && some.every((word) => all.includes(word));

const words = (text: string) => (normaliseText(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(singular);

function singular(word: string): string {
  if (/(?:x|ch|sh|ss)es$/.test(word)) return word.slice(0, -2);
  return word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
}
