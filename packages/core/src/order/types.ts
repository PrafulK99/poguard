import type { Action, OrderAction } from '../actions.ts';
import type { Finding, Note } from '../engine.ts';
import type { CheckedExtraction, CheckedLine } from '../extraction.ts';

/** Decimals are strings and dates are YYYY-MM-DD, as everywhere in this package. */
export interface PurchaseOrder {
  readonly number: string;
  readonly currency: string;
  readonly lines: readonly PurchaseOrderLine[];
}

export interface PurchaseOrderLine {
  readonly lineNo: number;
  readonly item: string;
  /** Other names that mean exactly this item, such as "haldi" for turmeric. */
  readonly aliases: readonly string[];
  readonly quantity: string;
  readonly unit: string;
  readonly packSize: string;
  readonly unitPrice: string;
  readonly critical: boolean;
  readonly supplierPriceHold: boolean;
  readonly needDate: string;
  readonly planning: StockPlan | null;
}

export interface StockPlan {
  readonly onHand: string;
  readonly dailyUsage: string;
  readonly safetyStock: string;
  /** The day the stock was counted. Never the system clock. */
  readonly stockAsOf: string;
}

/** What the safety check returned. Any flag or failure stops ACCEPT. */
export interface SafetyOutcome {
  readonly flags: readonly string[];
  readonly actions: readonly Action[];
  readonly llm: { readonly status: string };
  readonly blocksAccept: boolean;
}

export interface OrderInput {
  /** The PO this reply was filed under. */
  readonly po: PurchaseOrder;
  /** True when a person picked the PO for this email. It is then used if the email names none. */
  readonly poWasChosen: boolean;
  readonly emailText: string;
  /** Null when the LLM gave no usable answer. */
  readonly extraction: CheckedExtraction | null;
  readonly safety: SafetyOutcome;
  /** True when an earlier reply for this PO already exists. */
  readonly hasEarlierReply: boolean;
}

export type EmailReasonCode =
  | 'SAFETY_FLAG'
  | 'SAFETY_CHECK_FAILED'
  | 'EXTRACTION_FAILED'
  | 'PO_NUMBER_MISSING'
  | 'PO_NUMBER_UNCLEAR'
  | 'PO_NUMBER_DIFFERENT'
  | 'PO_WITHOUT_LINES'
  | 'EARLIER_REPLY'
  | 'PO_REFERENCE_REJECTED'
  | 'LISTED_LINE_NOT_MATCHED'
  | 'ITEM_NOT_MATCHED'
  | 'SUBSTITUTION_NOT_PLACED';

export type LineReasonCode =
  | 'EMAIL_NEEDS_REVIEW'
  | 'NOT_CONFIRMED'
  | 'SPLIT_DELIVERY'
  | 'ITEM_NAME_PARTIAL'
  | 'SUBSTITUTION_UNCLEAR'
  | 'FIELD_MISSING'
  | 'FIELD_UNCLEAR'
  | 'VALUE_INVALID'
  | 'PO_DATA_INVALID'
  | 'PLANNING_MISSING'
  | 'DELIVERY_BEFORE_STOCK_DATE'
  | 'CURRENCY_DIFFERS'
  | 'QUANTITY_UNDER_HALF';

/** Why a person must look. One reason is enough to stop ACCEPT. */
export interface ReviewReason<Code extends string = EmailReasonCode | LineReasonCode> {
  readonly code: Code;
  readonly message: string;
}

export const VALUE_FIELDS = ['quantity', 'unit', 'unitPrice', 'deliveryDate', 'currency'] as const;
export type ValueField = (typeof VALUE_FIELDS)[number];

/** A value and where it came from. The buyer must be able to tell a copied value from a stated one. */
export interface SourcedValue {
  readonly value: string;
  readonly source: 'email' | 'po' | 'assumed';
  readonly quote: string | null;
}

export type Status = 'ACCEPTED' | 'EXCEPTION' | 'NEEDS_REVIEW';

export interface LineDecision {
  readonly lineNo: number;
  readonly item: string;
  readonly status: Status;
  /** What the buyer sees. ACCEPT is never here beside a reason. */
  readonly actions: readonly OrderAction[];
  /** What the engine said, before the review checks. Null when it did not run. */
  readonly engineActions: readonly OrderAction[] | null;
  readonly findings: readonly Finding[];
  readonly notes: readonly (Note | LineNote)[];
  readonly reasons: readonly ReviewReason<LineReasonCode>[];
  readonly values: Readonly<Partial<Record<ValueField, SourcedValue>>>;
  /** The item offered instead, if any. */
  readonly substitute: string | null;
  /** Everything the email said about this line, with quotes. More than one for a split delivery. */
  readonly stated: readonly CheckedLine[];
  /** Values copied from the PO because the supplier confirmed "as per PO". */
  readonly copiedFields: readonly ValueField[];
  /** Accepted, but at least one value was copied and not stated by the supplier. */
  readonly acceptedByPoReference: boolean;
}

export interface LineNote {
  readonly code: 'CURRENCY_ASSUMED' | 'UNIT_ASSUMED';
  readonly message: string;
}

export interface OrderNote {
  readonly code: 'PO_ASSUMED';
  readonly message: string;
}

export interface OrderDecision {
  readonly status: Status;
  readonly rulesVersion: string;
  /** Once per email, never per line. */
  readonly safetyActions: readonly Action[];
  readonly reasons: readonly ReviewReason<EmailReasonCode>[];
  readonly notes: readonly OrderNote[];
  /** One for each PO line, in order. */
  readonly lines: readonly LineDecision[];
  /** What the email said about items that match no PO line. */
  readonly unmatched: readonly CheckedLine[];
}
