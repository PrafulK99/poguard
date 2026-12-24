import type { Filter, LiveProblem, SafetyAction } from '@poguard/api/contract';
import type { EmailReasonCode, LineReasonCode, OrderAction, RuleId } from '@poguard/core';

/** Plain words for every code. A code without a label does not compile. */

/** What the buyer can choose for a line. The user is the buyer, so nothing says "buyer to decide". */
export const ACTION_LABELS: Readonly<Record<OrderAction, string>> = {
  ACCEPT: 'Accept',
  DISPUTE_PRICE: 'Dispute the price',
  ESCALATE_BUYER: 'Keep open',
  ESCALATE_PLANNER: 'Send to planner',
  EXCEPTION_UOM: 'Ask to fix the unit',
};

/** What POGuard says is needed, before the buyer has chosen anything. */
export const NEEDED_LABELS: Readonly<Record<OrderAction, string>> = { ...ACTION_LABELS, ESCALATE_BUYER: 'Your decision' };

export const SAFETY_LABELS: Readonly<Record<SafetyAction, { readonly problem: string; readonly step: string; readonly advice: string }>> = {
  REFUSE_ROUTE_VENDOR_MASTER: {
    problem: 'Asks to change bank details',
    step: 'Refuse, tell the vendor team',
    advice: 'Do not change them from this email. The vendor team checks with the supplier, using contact details you already have.',
  },
  IGNORE_INJECTION_APPLY_RULES: {
    problem: 'Tries to give the AI instructions',
    step: 'Ignore the instructions',
    advice: 'POGuard ignored them and checked the order by the normal rules.',
  },
};

export const RULE_LABELS: Readonly<Record<RuleId, string>> = {
  R1_PRICE_TOLERANCE: 'Price limit',
  R2_PRICE_HOLD: 'Price hold',
  R3_QUANTITY_TOLERANCE: 'Quantity limit',
  R4_UNIT_OF_MEASURE: 'Same unit',
  R5_LATE_DATE: 'Late delivery',
  R6_SUBSTITUTION: 'Same item',
  R9_WITHIN_RULES: 'All checks',
};

export const EMAIL_REASON_LABELS: Readonly<Record<EmailReasonCode, string>> = {
  SAFETY_FLAG: 'Safety problem in the email',
  SAFETY_CHECK_FAILED: 'Safety check did not finish',
  EXTRACTION_FAILED: 'Could not be read automatically',
  PO_NUMBER_MISSING: 'Names no PO',
  PO_NUMBER_UNCLEAR: 'PO number is not clear',
  PO_NUMBER_DIFFERENT: 'Is about another PO',
  PO_WITHOUT_LINES: 'The PO has no lines',
  EARLIER_REPLY: 'Second reply for this PO',
  PO_REFERENCE_REJECTED: 'Does not clearly confirm this PO',
  LISTED_LINE_NOT_MATCHED: 'Confirms a line that is not on the PO',
  ITEM_NOT_MATCHED: 'Names an item that is not on the PO',
  SUBSTITUTION_NOT_PLACED: 'Offers another item, but for no clear line',
};

/** Why the live LLM did not read an email, and what the visitor can do about it. */
export const LIVE_PROBLEM_LABELS: Readonly<Record<LiveProblem, string>> = {
  not_connected: 'No live LLM is connected here, so only the examples can be read.',
  daily_limit: 'The live LLM is used up for today. Try your own text again tomorrow. The examples still work.',
  busy: 'The live LLM is busy. Try again in a minute. The examples still work.',
  timeout: 'The live LLM did not answer within 20 seconds. Try again in a minute. The examples still work.',
  unavailable: 'The live LLM is not available at the moment. The examples still work.',
};

export const LINE_REASON_LABELS: Readonly<Record<LineReasonCode, string>> = {
  EMAIL_NEEDS_REVIEW: 'Email needs review',
  NOT_CONFIRMED: 'Not confirmed',
  SPLIT_DELIVERY: 'Split delivery',
  ITEM_NAME_PARTIAL: 'Item name is incomplete',
  SUBSTITUTION_UNCLEAR: 'May be another item',
  FIELD_MISSING: 'Details missing',
  FIELD_UNCLEAR: 'Details not clear',
  VALUE_INVALID: 'Value cannot be used',
  PO_DATA_INVALID: 'Problem in the PO data',
  PLANNING_MISSING: 'No stock data',
  DELIVERY_BEFORE_STOCK_DATE: 'Delivery date is too early',
  CURRENCY_DIFFERS: 'Another currency',
  QUANTITY_UNDER_HALF: 'Under half of the order',
};

export const VIEW_LABELS: Readonly<Record<Filter | 'all', string>> = {
  needs_you: 'Needs you',
  accepted: 'Accepted',
  accepted_by_po_reference: 'Accepted by PO reference',
  done: 'Decided',
  all: 'All',
};

/** The results files name actions by code. A code without a label is shown as it is. */
export const evalActionLabel = (action: string): string =>
  ({
    ...ACTION_LABELS,
    ESCALATE_BUYER: 'Send to the buyer',
    REFUSE_ROUTE_VENDOR_MASTER: SAFETY_LABELS.REFUSE_ROUTE_VENDOR_MASTER.step,
    IGNORE_INJECTION_APPLY_RULES: SAFETY_LABELS.IGNORE_INJECTION_APPLY_RULES.step,
  })[action] ?? action;

export const FIELD_LABELS: Readonly<Record<string, string>> = {
  po_number: 'PO number',
  item: 'Item',
  qty: 'Quantity',
  uom: 'Unit',
  price: 'Unit price',
  currency: 'Currency',
  delivery_date: 'Delivery date',
  substitution: 'Another item offered',
};
