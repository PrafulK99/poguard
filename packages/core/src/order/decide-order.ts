import { ACTIONS, type OrderAction } from '../actions.ts';
import { Dec } from '../decimal.ts';
import { decide, type Decided } from '../engine.ts';
import type { CheckedExtraction } from '../extraction.ts';
import { classifyDelivery } from '../planning.ts';
import { DEFAULT_RULES, type RuleSettings } from '../rules.ts';
import { matchLines, type MatchedLine, type MatchResult } from './match.ts';
import { mayNameOrder } from './po-reference.ts';
import { stockCoverAt } from './stock-cover.ts';
import type {
  EmailReasonCode,
  LineDecision,
  LineReasonCode,
  OrderDecision,
  OrderInput,
  PurchaseOrderLine,
  ReviewReason,
  Status,
} from './types.ts';
import { resolveValues, type ResolvedValues } from './values.ts';

type EmailReason = ReviewReason<EmailReasonCode>;
type LineReason = ReviewReason<LineReasonCode>;

const FLAG_MESSAGES: Readonly<Record<string, string>> = {
  bank_change: 'The email asks to change bank details.',
  injection: 'The email contains instructions aimed at an AI.',
};

/**
 * Turns one supplier reply into one decision for each PO line. Pure: no network, database or clock.
 *
 * ACCEPT has to be earned. A line keeps it only when the engine returned ACCEPT and nothing, on the
 * line or in the email, needs review.
 */
export function decideOrder(input: OrderInput, rules: RuleSettings = DEFAULT_RULES): OrderDecision {
  const { po, extraction, safety } = input;
  const reasons = emailReasons(input);
  const isThisPo = !reasons.some(({ code }) => code === 'PO_NUMBER_DIFFERENT');

  // Lines about another PO must not be compared with this one.
  const matched: MatchResult =
    extraction !== null && isThisPo
      ? matchLines(po, extraction)
      : { lines: [], unmatched: extraction?.lines ?? [], reasons: [] };
  reasons.push(...matched.reasons);

  const claimQuote = extraction?.confirms_po_as_is.quote ?? null;
  const lines = po.lines.map((line) => {
    const match = matched.lines.find((candidate) => candidate.po === line);
    return match === undefined
      ? finishLine(line, NOT_COMPARED, reasons, [])
      : finishLine(line, decideLine(match, po.currency, claimQuote, rules), reasons, match.extracted);
  });

  return {
    status: orderStatus(reasons, lines),
    rulesVersion: rules.version,
    safetyActions: ACTIONS.filter((action) => safety.actions.includes(action)),
    reasons,
    notes: usesChosenPo(input)
      ? [{ code: 'PO_ASSUMED', message: `The email names no PO, so the chosen ${po.number} was used.` }]
      : [],
    lines,
    unmatched: matched.unmatched,
  };
}

/** Everything about the email as a whole that stops ACCEPT on every line. */
function emailReasons(input: OrderInput): EmailReason[] {
  const { po, extraction, safety, hasEarlierReply } = input;
  const reasons: EmailReason[] = [];
  if (safety.flags.length > 0 || safety.actions.length > 0) {
    reasons.push({ code: 'SAFETY_FLAG', message: safety.flags.map((flag) => FLAG_MESSAGES[flag] ?? 'The safety check raised a flag.').join(' ') || 'The safety check raised a flag.' });
  }
  // `blocksAccept` is checked on its own too, so a new kind of failure cannot slip through.
  if (safety.llm.status !== 'ok' || (safety.blocksAccept && reasons.length === 0)) {
    reasons.push({ code: 'SAFETY_CHECK_FAILED', message: 'The safety check could not be completed.' });
  }
  if (hasEarlierReply) {
    reasons.push({ code: 'EARLIER_REPLY', message: 'Another reply for this PO came earlier. This one may change it.' });
  }
  if (po.lines.length === 0) reasons.push({ code: 'PO_WITHOUT_LINES', message: 'The PO has no lines.' });
  if (extraction === null) {
    reasons.push({ code: 'EXTRACTION_FAILED', message: 'The email could not be read automatically.' });
    return reasons;
  }
  if (!usesChosenPo(input)) reasons.push(...poNumberReasons(po.number, extraction, input.poWasChosen));
  reasons.push(...claimReasons(extraction));
  return reasons;
}

/** Only when the LLM found no PO number and code finds nothing in the text that could be one. */
const usesChosenPo = ({ extraction, poWasChosen, emailText }: OrderInput) =>
  poWasChosen && extraction?.po_number.status === 'missing' && !mayNameOrder(emailText);

function poNumberReasons(
  expected: string,
  { po_number: stated }: CheckedExtraction,
  poWasChosen: boolean,
): EmailReason[] {
  if (stated.status === 'missing') {
    return poWasChosen
      ? [{ code: 'PO_NUMBER_UNCLEAR', message: 'The email may name an order, but its number could not be read.' }]
      : [{ code: 'PO_NUMBER_MISSING', message: 'The email does not name a PO.' }];
  }
  if (stated.status === 'ambiguous') {
    return [{ code: 'PO_NUMBER_UNCLEAR', message: `The PO number is not clear: ${stated.problem}.` }];
  }
  return stated.value === expected
    ? []
    : [{ code: 'PO_NUMBER_DIFFERENT', message: `The email is about ${stated.value}, not ${expected}.` }];
}

function claimReasons({ confirms_po_as_is: claim }: CheckedExtraction): EmailReason[] {
  return claim.needsReview === true || claim.problem !== undefined
    ? [{ code: 'PO_REFERENCE_REJECTED', message: `"As per PO" was not accepted: ${claim.problem ?? 'it needs review'}.` }]
    : [];
}

const FIELD_NAMES: Readonly<Record<string, string>> = {
  'po.quantity': 'quantity',
  'po.packSize': 'pack size',
  'po.unitPrice': 'unit price',
  'po.unit': 'unit',
  'confirmation.quantity': 'quantity',
  'confirmation.unitPrice': 'unit price',
  'confirmation.unit': 'unit',
};

/** What is known about a line before the reasons about the whole email are added. */
interface LineResult {
  readonly engine: Decided | null;
  readonly resolved: ResolvedValues;
  readonly reasons: readonly LineReason[];
  readonly substitute: string | null;
}

const NO_VALUES: ResolvedValues = { values: {}, copiedFields: [], reasons: [], notes: [] };
const NOT_COMPARED: LineResult = {
  engine: null,
  resolved: NO_VALUES,
  reasons: [{ code: 'NOT_CONFIRMED', message: 'This line could not be compared with the email.' }],
  substitute: null,
};

function decideLine(
  { po, extracted, partialName, covered }: MatchedLine,
  currency: string,
  claimQuote: string | null,
  rules: RuleSettings,
): LineResult {
  const reject = (code: LineReasonCode, message: string): LineResult => ({
    engine: null,
    resolved: NO_VALUES,
    reasons: [{ code, message }],
    substitute: null,
  });
  if (extracted.length > 1) {
    return reject('SPLIT_DELIVERY', `The email gives ${extracted.length} entries for this line, such as a split delivery.`);
  }
  const [line] = extracted;
  if (line === undefined && !covered) return reject('NOT_CONFIRMED', 'The email does not confirm this line.');

  const isSubstitute = line?.substitution.value === true;
  const substitute = isSubstitute ? (line.item.value ?? 'another item') : null;
  // "As per PO" says nothing about an item that is not on the PO.
  const resolved = resolveValues(po, currency, line, { covered: covered && !isSubstitute, quote: claimQuote });
  const reasons: LineReason[] = [...resolved.reasons];
  const result = (engine: Decided | null): LineResult => ({ engine, resolved, reasons, substitute });

  if (partialName) {
    reasons.push({ code: 'ITEM_NAME_PARTIAL', message: 'The email names this item only in part, so it may be another item.' });
  }
  if (line?.substitution.status === 'ambiguous') {
    reasons.push({ code: 'SUBSTITUTION_UNCLEAR', message: 'The email may offer another item.' });
    return result(null);
  }

  const { quantity, unit, unitPrice, deliveryDate, currency: stated } = resolved.values;
  if (!quantity || !unit || !unitPrice || !deliveryDate) return result(null);

  if (po.planning === null) {
    reasons.push({ code: 'PLANNING_MISSING', message: 'There is no stock data for this line.' });
    return result(null);
  }
  const cover = stockCoverAt(deliveryDate.value, po.planning);
  if (cover === 'before_stock_date') {
    reasons.push({
      code: 'DELIVERY_BEFORE_STOCK_DATE',
      message: `Delivery on ${deliveryDate.value} is before the stock count of ${po.planning.stockAsOf}.`,
    });
    return result(null);
  }
  if (cover === 'invalid') {
    reasons.push({ code: 'PO_DATA_INVALID', message: 'The stock data for this line is not valid.' });
    return result(null);
  }

  // An unclear currency has no value here. Its price must not be compared either.
  const currencyDiffers = stated?.value !== currency;
  if (currencyDiffers && stated) {
    reasons.push({ code: 'CURRENCY_DIFFERS', message: `The price is in ${stated.value}, but the PO is in ${currency}.` });
  }

  const decision = decide(
    {
      po: {
        item: po.item,
        quantity: po.quantity,
        unit: po.unit,
        packSize: po.packSize,
        unitPrice: po.unitPrice,
        critical: po.critical,
        supplierPriceHold: po.supplierPriceHold,
      },
      confirmation: {
        item: substitute === null ? po.item : substituteName(substitute, po.item),
        quantity: quantity.value,
        unit: unit.value,
        unitPrice: unitPrice.value,
        currencyDiffers,
        delivery: classifyDelivery(po.needDate, deliveryDate.value),
      },
      planning: { coverStaysAboveSafetyStockIfLate: cover === 'above_safety_stock' },
    },
    rules,
  );
  if (decision.status === 'INVALID_INPUT') {
    reasons.push(
      ...decision.issues.map(({ path }): LineReason => ({
        code: path.startsWith('po.') ? 'PO_DATA_INVALID' : 'VALUE_INVALID',
        message: path.startsWith('po.')
          ? `The PO has a value that cannot be used: ${FIELD_NAMES[path] ?? 'unknown field'}.`
          : `The email has a value that cannot be used: ${FIELD_NAMES[path] ?? 'unknown field'}.`,
      })),
    );
    return result(null);
  }

  if (!isSubstitute && isUnderHalf(po, quantity.value, unit.value, rules)) {
    reasons.push({ code: 'QUANTITY_UNDER_HALF', message: 'Less than half of the ordered quantity is confirmed.' });
  }
  return result(decision);
}

/** The engine sees a substitution only as a different name, so the same name must not reach it. */
const substituteName = (offered: string, ordered: string) =>
  offered === ordered ? `${offered} (offered as a substitute)` : offered;

/** Exactly half is not under half (D7). Units that cannot be converted already go to a human. */
function isUnderHalf(po: PurchaseOrderLine, quantity: string, unit: string, rules: RuleSettings): boolean {
  if (unit !== po.unit && unit !== rules.packUnit) return false;
  const confirmed = new Dec(quantity).times(unit === po.unit ? 1 : po.packSize);
  return confirmed.times(2).lt(po.quantity);
}

/** The one place where ACCEPT can survive. */
function finishLine(
  po: PurchaseOrderLine,
  line: LineResult,
  email: readonly EmailReason[],
  stated: LineDecision['stated'],
): LineDecision {
  const engineActions = line.engine?.actions ?? null;
  const exceptions = (engineActions ?? []).filter((action) => action !== 'ACCEPT');
  const reasons = [...line.reasons];
  // A line that is already an exception goes to a human anyway, and keeps its own actions.
  if (email.length > 0 && exceptions.length === 0) {
    reasons.push({ code: 'EMAIL_NEEDS_REVIEW', message: 'The email as a whole needs review.' });
  }
  const isAccepted =
    reasons.length === 0 && email.length === 0 && engineActions?.length === 1 && engineActions[0] === 'ACCEPT';
  const actions: readonly OrderAction[] = isAccepted ? ['ACCEPT'] : exceptions;
  const copied = line.resolved.copiedFields;

  return {
    lineNo: po.lineNo,
    item: po.item,
    status: isAccepted ? 'ACCEPTED' : reasons.length > 0 || exceptions.length === 0 ? 'NEEDS_REVIEW' : 'EXCEPTION',
    actions,
    engineActions,
    findings: line.engine?.findings ?? [],
    notes: [...(line.engine?.notes ?? []), ...line.resolved.notes],
    reasons,
    values: line.resolved.values,
    substitute: line.substitute,
    stated,
    copiedFields: copied,
    acceptedByPoReference: isAccepted && copied.length > 0,
  };
}

function orderStatus(reasons: readonly EmailReason[], lines: readonly LineDecision[]): Status {
  if (reasons.length > 0 || lines.some(({ status }) => status === 'NEEDS_REVIEW')) return 'NEEDS_REVIEW';
  return lines.length > 0 && lines.every(({ status }) => status === 'ACCEPTED') ? 'ACCEPTED' : 'EXCEPTION';
}
