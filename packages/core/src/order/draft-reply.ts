import type { Action, OrderAction } from '../actions.ts';
import type { Finding } from '../engine.ts';
import type { EmailReasonCode, LineReasonCode, PurchaseOrderLine, SourcedValue, ValueField } from './types.ts';
import { showPrice } from './show-price.ts';
import { unitName } from './unit-names.ts';

export interface DraftLine {
  readonly ordered: Pick<PurchaseOrderLine, 'lineNo' | 'item' | 'quantity' | 'unit' | 'unitPrice' | 'needDate'>;
  /** The actions that count now: the buyer's choice, or the ones first decided. Empty when still open. */
  readonly actions: readonly OrderAction[];
  readonly ruleIds: readonly Finding['ruleId'][];
  readonly reasonCodes: readonly LineReasonCode[];
  readonly values: Readonly<Partial<Record<ValueField, Pick<SourcedValue, 'value'>>>>;
}

export interface DraftInput {
  readonly poNumber: string;
  readonly currency: string;
  readonly safetyActions: readonly Action[];
  readonly reasonCodes: readonly EmailReasonCode[];
  readonly lines: readonly DraftLine[];
}

/**
 * Writes a reply from templates, with no LLM. It uses item names from the PO and checked numbers and
 * dates only, never the supplier's wording, so nothing in an email can write our answer.
 */
export function draftReply(input: DraftInput): string {
  const { poNumber, lines, safetyActions } = input;
  const isAccepted = lines.length > 0 && lines.every(({ actions }) => isAccept(actions));
  const list = (texts: readonly string[]) => texts.map((text) => `- ${text}`).join('\n');
  const paragraphs = isAccepted
    ? [
        `Thank you for your reply about ${poNumber}. We accept the order:`,
        list(lines.map((line) => `${name(line)}: ${terms(line, input.currency)}`)),
      ]
    : [
        `Thank you for your reply about ${poNumber}. We cannot accept the order yet.`,
        ...emailQuestions(input.reasonCodes),
        list(lines.map((line) => `${name(line)}: ${lineText(line, input.currency)}`)),
      ];
  if (safetyActions.includes('REFUSE_ROUTE_VENDOR_MASTER')) {
    paragraphs.push(
      'We do not change bank details by email. Our vendor team will contact you, using the contact details we already have.',
    );
  }
  return ['Hello,', ...paragraphs.filter((text) => text !== ''), 'Regards'].join('\n\n');
}

const isAccept = (actions: readonly OrderAction[]) => actions.length === 1 && actions[0] === 'ACCEPT';
const name = ({ ordered }: DraftLine) => `Line ${ordered.lineNo}, ${ordered.item}`;

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const showDate = (iso: string) => day.format(new Date(iso));

/** Only what is known. A buyer can accept a line whose terms were never clear. */
function terms({ values }: DraftLine, currency: string): string {
  const { quantity, unit, unitPrice, deliveryDate } = values;
  if (!quantity || !unit || !unitPrice || !deliveryDate) return 'agreed.';
  return `${quantity.value} ${unitName(unit.value)} at ${showPrice(unitPrice.value, values.currency?.value ?? currency)}, delivery ${showDate(deliveryDate.value)}.`;
}

function emailQuestions(codes: readonly EmailReasonCode[]): string[] {
  const has = (...wanted: EmailReasonCode[]) => wanted.some((code) => codes.includes(code));
  return [
    has('PO_NUMBER_MISSING', 'PO_NUMBER_UNCLEAR', 'PO_NUMBER_DIFFERENT')
      ? 'Please confirm which PO number your reply is about.'
      : '',
    has('EARLIER_REPLY') ? 'You also sent an earlier reply. Please confirm that this one replaces it.' : '',
    has('LISTED_LINE_NOT_MATCHED', 'ITEM_NOT_MATCHED', 'SUBSTITUTION_NOT_PLACED')
      ? 'Your reply names an item that we could not match to this PO. Please tell us which PO line it is for.'
      : '',
    has('PO_REFERENCE_REJECTED', 'EXTRACTION_FAILED')
      ? 'Please confirm the quantity, unit price and delivery date for each line.'
      : '',
  ];
}

function lineText(line: DraftLine, currency: string): string {
  if (isAccept(line.actions)) return 'no open points.';
  const texts = [...actionTexts(line, currency), ...(line.actions.length === 0 ? reasonTexts(line) : [])];
  return texts.length > 0 ? texts.join(' ') : 'we are checking this line and will come back to you.';
}

function actionTexts({ actions, ruleIds, ordered, values }: DraftLine, currency: string): string[] {
  const texts: string[] = [];
  const price = values.unitPrice?.value;
  const poPrice = showPrice(ordered.unitPrice, currency);
  if (actions.includes('DISPUTE_PRICE')) {
    texts.push(
      price !== undefined && ruleIds.includes('R2_PRICE_HOLD')
        ? `your price of ${showPrice(price, currency)} is higher than the ${poPrice} you agreed to hold. Please supply at that price.`
        : `please supply at the PO price of ${poPrice}.`,
    );
  }
  if (actions.includes('ESCALATE_BUYER')) {
    if (ruleIds.includes('R1_PRICE_TOLERANCE') && price !== undefined) {
      texts.push(`your price is ${showPrice(price, currency)}, but the PO says ${poPrice}. Please confirm the PO price, or tell us why it changed.`);
    }
    if (ruleIds.includes('R3_QUANTITY_TOLERANCE') && values.quantity && values.unit) {
      texts.push(
        `you confirmed ${values.quantity.value} ${unitName(values.unit.value)}, but we ordered ${ordered.quantity} ${unitName(ordered.unit)}. Please tell us if you can supply the full order.`,
      );
    }
    if (ruleIds.includes('R6_SUBSTITUTION')) {
      texts.push('you offered a different item. Please do not send it until we approve it.');
    }
  }
  if (actions.includes('EXCEPTION_UOM')) {
    texts.push(`our PO is in ${unitName(ordered.unit)}. Please confirm the quantity and the price in that unit.`);
  }
  if (actions.includes('ESCALATE_PLANNER')) {
    texts.push(`we need delivery by ${showDate(ordered.needDate)}. Please tell us if you can deliver by then.`);
  }
  return texts;
}

const QUESTIONS: Readonly<Partial<Record<LineReasonCode, string>>> = {
  NOT_CONFIRMED: 'please confirm the quantity, unit price and delivery date.',
  SPLIT_DELIVERY: 'please confirm the quantity and date of each delivery.',
  ITEM_NAME_PARTIAL: 'please confirm that you mean this exact item.',
  SUBSTITUTION_UNCLEAR: 'please confirm that you will supply this item and not another one.',
  FIELD_MISSING: 'some details are missing. Please confirm the quantity, unit price and delivery date.',
  FIELD_UNCLEAR: 'some details are not clear. Please confirm the quantity, unit price and delivery date.',
  VALUE_INVALID: 'please confirm the quantity, unit price and delivery date.',
  CURRENCY_DIFFERS: 'please confirm the price in the currency of the PO.',
  QUANTITY_UNDER_HALF: 'you confirmed less than half of the order. Please tell us when you can supply the rest.',
};

const reasonTexts = ({ reasonCodes }: DraftLine) => {
  const texts = reasonCodes.flatMap((code) => QUESTIONS[code] ?? []);
  // One question for each line is enough when they ask for the same details.
  return texts.slice(0, 1);
};
