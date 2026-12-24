import type { MessageDetail } from '@poguard/api/contract';
import type { CheckedLine, LineDecision, PurchaseOrder } from '@poguard/core';

const line1: PurchaseOrder['lines'][number] = {
  lineNo: 1,
  item: 'turmeric powder',
  aliases: [],
  quantity: '1000',
  unit: 'KG',
  packSize: '25',
  unitPrice: '150',
  critical: false,
  supplierPriceHold: false,
  needDate: '2027-01-10',
  planning: null,
};
export const PO: PurchaseOrder = { number: 'PO-2002', currency: 'INR', lines: [line1] };

const missing = { status: 'missing', value: null, quote: null } as const;
export const statedLine = (changes: Partial<CheckedLine> = {}): CheckedLine => ({
  item: { status: 'found', value: 'haldi', quote: 'haldi' },
  qty: missing,
  uom: missing,
  price: missing,
  currency: missing,
  delivery_date: missing,
  substitution: { status: 'found', value: false, quote: null },
  ...changes,
});

const email = (value: string, quote: string) => ({ value, source: 'email', quote }) as const;
export const decided = (changes: Partial<LineDecision> = {}): LineDecision => ({
  lineNo: 1,
  item: 'turmeric powder',
  status: 'EXCEPTION',
  actions: ['ESCALATE_BUYER'],
  engineActions: ['ESCALATE_BUYER'],
  findings: [{ ruleId: 'R1_PRICE_TOLERANCE', action: 'ESCALATE_BUYER', reason: 'Confirmed price 162 is outside the allowed 147 to 153.' }],
  notes: [],
  reasons: [],
  values: {
    quantity: email('1000', 'haldi 1000 kg'),
    unit: email('KG', 'haldi 1000 kg'),
    unitPrice: email('162', 'rs 162 per kg'),
    deliveryDate: email('2027-01-10', 'Delivery 10 Jan'),
    currency: email('INR', 'rs 162 per kg'),
  },
  substitute: null,
  stated: [],
  copiedFields: [],
  acceptedByPoReference: false,
  ...changes,
});

export const accepted = (changes: Partial<LineDecision> = {}): LineDecision => ({
  ...decided(),
  status: 'ACCEPTED',
  actions: ['ACCEPT'],
  engineActions: ['ACCEPT'],
  findings: [{ ruleId: 'R9_WITHIN_RULES', action: 'ACCEPT', reason: 'Everything is within the rules.' }],
  values: { ...decided().values, unitPrice: email('150', 'rs 150 per kg') },
  ...changes,
});

export const message = (changes: Partial<MessageDetail> = {}): MessageDetail => ({
  id: '11111111-1111-4111-8111-111111111111',
  poNumber: 'PO-2002',
  supplier: 'Suncrest Spices',
  receivedAt: '2026-12-23',
  isOwnTry: false,
  status: 'EXCEPTION',
  finished: true,
  reviewed: false,
  keptOpen: false,
  safetyActions: [],
  reasons: [],
  lines: [decided()],
  po: PO,
  text: 'Hello,\n\nPO-2002: haldi 1000 kg possible, but rate is now rs 162 per kg. Delivery 10 Jan.\n\nMeena',
  hasLaterReply: false,
  safetyQuotes: [],
  notes: [],
  unmatched: [],
  review: null,
  liveProblem: null,
  log: null,
  ...changes,
});

/** Every way an order can be open. None of them may ever look accepted. */
export const OPEN_ORDERS: readonly (readonly [string, MessageDetail])[] = [
  ['an exception', message()],
  ['an accepted line in an order that needs review', message({ status: 'NEEDS_REVIEW', lines: [accepted()] })],
  [
    'a line that passed the engine in an email that needs review',
    message({
      status: 'NEEDS_REVIEW',
      reasons: [{ code: 'EARLIER_REPLY', message: 'Another reply came earlier.' }],
      lines: [accepted({ status: 'NEEDS_REVIEW', actions: [], reasons: [{ code: 'EMAIL_NEEDS_REVIEW', message: 'x' }] })],
    }),
  ],
  [
    'a line under half of the order',
    message({
      status: 'NEEDS_REVIEW',
      lines: [accepted({ status: 'NEEDS_REVIEW', actions: [], reasons: [{ code: 'QUANTITY_UNDER_HALF', message: 'x' }] })],
    }),
  ],
  [
    'a safety problem',
    message({
      status: 'NEEDS_REVIEW',
      safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'],
      reasons: [{ code: 'SAFETY_FLAG', message: 'x' }],
      lines: [accepted({ status: 'NEEDS_REVIEW', actions: [], reasons: [{ code: 'EMAIL_NEEDS_REVIEW', message: 'x' }] })],
    }),
  ],
  ['an unfinished message', message({ status: 'NEEDS_REVIEW', finished: false, lines: [] })],
  // The API never sends this. The page must not trust the status alone.
  ['an unfinished message with a wrong status', message({ status: 'ACCEPTED', finished: false, lines: [] })],
];
