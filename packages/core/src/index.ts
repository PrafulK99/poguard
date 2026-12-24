export { ACTIONS, type Action, type OrderAction } from './actions.ts';
export { numberAppears, quoteAppears, referenceAppears, wordsAppear } from './email-text.ts';
export {
  decide,
  type Decided,
  type Decision,
  type Finding,
  type InvalidInput,
  type Note,
} from './engine.ts';
export {
  checkExtraction,
  rawExtractionJsonSchema,
  rawExtractionSchema,
  type CheckedConfirms,
  type CheckedExtraction,
  type CheckedField,
  type CheckedLine,
  type RawExtraction,
  type SupplierEmail,
} from './extraction.ts';
export { classifyDelivery, staysAboveSafetyStock } from './planning.ts';
export { DEFAULT_RULES, type RuleId, type RuleSettings } from './rules.ts';
export { lineInputSchema, type Delivery, type LineInput } from './schemas.ts';
export {
  findSafetyPatterns,
  SAFETY_ACTIONS,
  SAFETY_FLAGS,
  type PatternHit,
  type SafetyFlag,
} from './safety.ts';
export { decideOrder } from './order/decide-order.ts';
export { draftReply, type DraftInput, type DraftLine } from './order/draft-reply.ts';
export type {
  EmailReasonCode,
  LineDecision,
  LineReasonCode,
  OrderDecision,
  OrderInput,
  OrderNote,
  PurchaseOrder,
  PurchaseOrderLine,
  ReviewReason,
  SafetyOutcome,
  SourcedValue,
  Status,
  StockPlan,
  ValueField,
} from './order/types.ts';
