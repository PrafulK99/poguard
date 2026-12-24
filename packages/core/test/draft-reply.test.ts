import { describe, expect, it } from 'vitest';
import { draftReply, type DraftInput, type DraftLine } from '../src/index.ts';

const values = {
  quantity: { value: '1000' },
  unit: { value: 'KG' },
  unitPrice: { value: '162' },
  deliveryDate: { value: '2027-01-20' },
  currency: { value: 'INR' },
};
const line = (changes: Partial<DraftLine> = {}): DraftLine => ({
  ordered: { lineNo: 1, item: 'turmeric powder', quantity: '1000', unit: 'KG', unitPrice: '150', needDate: '2027-01-10' },
  actions: ['ACCEPT'],
  ruleIds: ['R9_WITHIN_RULES'],
  reasonCodes: [],
  values,
  ...changes,
});
const draft = (lines: DraftLine[], changes: Partial<DraftInput> = {}) =>
  draftReply({ poNumber: 'PO-2002', currency: 'INR', safetyActions: [], reasonCodes: [], lines, ...changes });

describe('draftReply', () => {
  it('accepts the order only when every line is accepted', () => {
    expect(draft([line()])).toContain('We accept the order:\n\n- Line 1, turmeric powder: 1000 kg at ₹162.00, delivery 20 Jan 2027.');
    const mixed = draft([line(), line({ actions: ['ESCALATE_BUYER'], ruleIds: ['R1_PRICE_TOLERANCE'] })]);
    expect(mixed).toContain('We cannot accept the order yet.');
    expect(mixed).not.toContain('We accept');
    for (const open of [draft([]), draft([line({ actions: [], reasonCodes: ['NOT_CONFIRMED'] })])]) {
      expect(open).not.toContain('We accept');
    }
  });

  it.each([
    [{ actions: ['ESCALATE_BUYER'], ruleIds: ['R1_PRICE_TOLERANCE'] }, 'your price is ₹162.00, but the PO says ₹150.00'],
    [{ actions: ['ESCALATE_BUYER'], ruleIds: ['R3_QUANTITY_TOLERANCE'], values: { ...values, quantity: { value: '600' } } }, 'you confirmed 600 kg, but we ordered 1000 kg'],
    [{ actions: ['ESCALATE_BUYER'], ruleIds: ['R6_SUBSTITUTION'] }, 'do not send it until we approve it'],
    [{ actions: ['DISPUTE_PRICE'], ruleIds: ['R2_PRICE_HOLD'] }, 'higher than the ₹150.00 you agreed to hold'],
    [{ actions: ['DISPUTE_PRICE'], ruleIds: [] }, 'please supply at the PO price of ₹150.00'],
    [{ actions: ['ESCALATE_PLANNER'], ruleIds: ['R5_LATE_DATE'] }, 'we need delivery by 10 Jan 2027'],
    [{ actions: ['EXCEPTION_UOM'], ruleIds: ['R4_UNIT_OF_MEASURE'] }, 'our PO is in kg. Please confirm the quantity and the price in that unit.'],
    [{ actions: ['ESCALATE_BUYER'], ruleIds: [] }, 'we are checking this line'],
    [{ actions: [], reasonCodes: ['SPLIT_DELIVERY'] }, 'the quantity and date of each delivery'],
    [{ actions: [], reasonCodes: ['EMAIL_NEEDS_REVIEW'] }, 'we are checking this line'],
  ] as [Partial<DraftLine>, string][])('explains %o', (changes, text) => {
    expect(draft([line(changes)])).toContain(text);
  });

  it('refuses a bank change, even in an accepted order', () => {
    const text = draft([line()], { safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'], reasonCodes: ['SAFETY_FLAG'] });
    expect(text).toContain('We do not change bank details by email.');
  });

  it('asks about the PO number only while the order is open', () => {
    const reasonCodes = ['PO_NUMBER_DIFFERENT'] as const;
    expect(draft([line({ actions: [] })], { reasonCodes })).toContain('which PO number');
    expect(draft([line()], { reasonCodes })).not.toContain('which PO number');
  });
});
