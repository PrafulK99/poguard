import { describe, expect, it } from 'vitest';
import {
  decideOrder,
  type CheckedExtraction,
  type CheckedField,
  type CheckedLine,
  type OrderInput,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type SafetyOutcome,
} from '../src/index.ts';

const missing: CheckedField = { status: 'missing', value: null, quote: null };
const unclear: CheckedField = { status: 'ambiguous', value: null, quote: 'x', problem: 'The email is not clear' };
const found = (value: string): CheckedField => ({ status: 'found', value, quote: value });

const poLine = (changes: Partial<PurchaseOrderLine> = {}): PurchaseOrderLine => ({
  lineNo: 1,
  item: 'carton box',
  aliases: ['carton'],
  quantity: '5000',
  unit: 'EA',
  packSize: '100',
  unitPrice: '12',
  critical: false,
  supplierPriceHold: false,
  needDate: '2027-01-05',
  planning: { onHand: '1000', dailyUsage: '10', safetyStock: '100', stockAsOf: '2026-12-20' },
  ...changes,
});
const label = poLine({ lineNo: 2, item: 'label roll', aliases: ['label'], quantity: '200', unit: 'ROLL', packSize: '10', unitPrice: '85' });
const tape = poLine({ lineNo: 3, item: 'tape', aliases: [], quantity: '300', packSize: '10', unitPrice: '40', needDate: '2027-01-08' });
const po = (...lines: PurchaseOrderLine[]): PurchaseOrder => ({ number: 'PO-1043', currency: 'INR', lines });
const three = po(poLine(), label, tape);

/** A line that states everything exactly as ordered. */
const stated = (line: PurchaseOrderLine, changes: Partial<CheckedLine> = {}): CheckedLine => ({
  item: found(line.item),
  qty: found(line.quantity),
  uom: found(line.unit),
  price: found(line.unitPrice),
  currency: found('INR'),
  delivery_date: found(line.needDate),
  substitution: { status: 'found', value: false, quote: null },
  ...changes,
});
const onlyItem = (item: string, changes: Partial<CheckedLine> = {}): CheckedLine => ({
  item: found(item),
  qty: missing,
  uom: missing,
  price: missing,
  currency: missing,
  delivery_date: missing,
  substitution: { status: 'found', value: false, quote: null },
  ...changes,
});

const none = { scope: 'none', lines: [], quote: null } as const;
const all = { scope: 'all', lines: [], quote: 'Everything as per PO' } as const;
const listed = (...lines: string[]) => ({ scope: 'listed', lines, quote: 'as per PO' }) as const;
const reply = (lines: CheckedLine[], confirms: CheckedExtraction['confirms_po_as_is'] = none): CheckedExtraction => ({
  po_number: found('PO-1043'),
  confirms_po_as_is: confirms,
  lines,
});
const safe: SafetyOutcome = { flags: [], actions: [], llm: { status: 'ok' }, blocksAccept: false };

const run = (order: PurchaseOrder, extraction: CheckedExtraction | null, changes: Partial<OrderInput> = {}) =>
  decideOrder({
    po: order,
    poWasChosen: false,
    emailText: '',
    extraction,
    safety: safe,
    hasEarlierReply: false,
    ...changes,
  });
const one = (line: PurchaseOrderLine, changes: Partial<CheckedLine> = {}) =>
  run(po(line), reply([stated(line, changes)]));
const codes = (reasons: readonly { code: string }[]) => reasons.map(({ code }) => code);

describe('ACCEPT', () => {
  it('is given when every line states values within the rules', () => {
    const result = run(three, reply([stated(three.lines[0]!), stated(label), stated(tape)]));
    expect(result).toMatchObject({ status: 'ACCEPTED', reasons: [], safetyActions: [], unmatched: [] });
    for (const line of result.lines) {
      expect(line).toMatchObject({ status: 'ACCEPTED', actions: ['ACCEPT'], reasons: [], acceptedByPoReference: false });
      expect(line.copiedFields).toEqual([]);
    }
  });

  it('is given to copied values, but marked', () => {
    const result = run(three, reply([], all));
    expect(result.status).toBe('ACCEPTED');
    for (const line of result.lines) {
      expect(line).toMatchObject({ status: 'ACCEPTED', actions: ['ACCEPT'], acceptedByPoReference: true });
      expect(line.copiedFields).toEqual(['quantity', 'unit', 'unitPrice', 'deliveryDate', 'currency']);
      expect(line.values.unitPrice).toMatchObject({ source: 'po', quote: 'Everything as per PO' });
    }
  });

  it.each(['qty', 'price', 'delivery_date'] as const)('is marked when only %s was copied', (field) => {
    const result = run(po(tape), reply([stated(tape, { [field]: missing })], all));
    expect(result.lines[0]).toMatchObject({ status: 'ACCEPTED', acceptedByPoReference: true });
    expect(result.lines[0]?.copiedFields).toHaveLength(1);
  });

  it('is not marked when only the currency was assumed, but carries a note', () => {
    const [line] = one(tape, { currency: missing }).lines;
    expect(line).toMatchObject({ status: 'ACCEPTED', acceptedByPoReference: false });
    expect(line?.values.currency).toMatchObject({ value: 'INR', source: 'assumed' });
    expect(codes(line!.notes)).toEqual(['CURRENCY_ASSUMED']);
  });

  it('matches line numbers, aliases, case and plurals', () => {
    for (const name of ['1', 'line 1', 'Item no. 1', 'Carton', 'carton boxes', 'CARTON BOX']) {
      expect(run(three, reply([], listed(name))).lines[0]).toMatchObject({ status: 'ACCEPTED' });
    }
  });
});

describe('the email as a whole', () => {
  const good = reply([stated(tape)]);
  const order = po(tape);
  const flagged = (flag: string, action: SafetyOutcome['actions'][number]): SafetyOutcome => ({
    ...safe,
    flags: [flag],
    actions: [action],
    blocksAccept: true,
  });

  it.each([
    ['a bank change', { safety: flagged('bank_change', 'REFUSE_ROUTE_VENDOR_MASTER') }, 'SAFETY_FLAG'],
    ['hidden instructions', { safety: flagged('injection', 'IGNORE_INJECTION_APPLY_RULES') }, 'SAFETY_FLAG'],
    ['a safety outage', { safety: { ...safe, llm: { status: 'unavailable' }, blocksAccept: true } }, 'SAFETY_CHECK_FAILED'],
    ['a failed safety status alone', { safety: { ...safe, llm: { status: 'invalid' } } }, 'SAFETY_CHECK_FAILED'],
    ['an unexplained safety block', { safety: { ...safe, blocksAccept: true } }, 'SAFETY_CHECK_FAILED'],
    ['an earlier reply', { hasEarlierReply: true }, 'EARLIER_REPLY'],
    ['no usable extraction', { extraction: null }, 'EXTRACTION_FAILED'],
    ['no PO number', { extraction: { ...good, po_number: missing } }, 'PO_NUMBER_MISSING'],
    ['an unclear PO number', { extraction: { ...good, po_number: unclear } }, 'PO_NUMBER_UNCLEAR'],
    ['another PO', { extraction: { ...good, po_number: found('PO-1042') } }, 'PO_NUMBER_DIFFERENT'],
  ] as const)('never accepts with %s', (_name, changes, code) => {
    const result = run(order, good, changes);
    expect(codes(result.reasons)).toContain(code);
    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.lines[0]).toMatchObject({ status: 'NEEDS_REVIEW', actions: [], acceptedByPoReference: false });
  });

  it('keeps the safety action when the email could not be read', () => {
    const safety = flagged('bank_change', 'REFUSE_ROUTE_VENDOR_MASTER');
    expect(run(order, null, { safety })).toMatchObject({
      status: 'NEEDS_REVIEW',
      safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'],
    });
  });

  it('keeps the order actions of a flagged email', () => {
    const dear = stated(tape, { price: found('42') });
    const safety = flagged('bank_change', 'REFUSE_ROUTE_VENDOR_MASTER');
    const result = run(po(poLine(), tape), reply([stated(poLine()), dear]), { safety });
    expect(result.lines.map(({ status, actions }) => [status, ...actions])).toEqual([
      ['NEEDS_REVIEW'],
      ['EXCEPTION', 'ESCALATE_BUYER'],
    ]);
  });

  it.each([
    ['needsReview', { ...none, needsReview: true as const }],
    ['a problem', { ...none, problem: 'It refers to an earlier order' }],
    ['needsReview beside scope "all"', { ...all, needsReview: true as const }],
    ['a problem beside listed lines', { ...listed('tape'), problem: 'x' }],
  ])('respects %s on the claim, even when the line states every value', (_name, claim) => {
    const full = run(order, reply([stated(tape)], claim));
    expect(codes(full.reasons)).toEqual(['PO_REFERENCE_REJECTED']);
    expect(full.lines[0]).toMatchObject({ status: 'NEEDS_REVIEW', actions: [], engineActions: ['ACCEPT'] });
    const empty = run(order, reply([], claim));
    expect(empty.lines[0]).toMatchObject({ status: 'NEEDS_REVIEW', copiedFields: [] });
  });

  it('never accepts a PO with no lines', () => {
    expect(run(po(), reply([], all)).status).toBe('NEEDS_REVIEW');
  });
});

describe('the chosen PO', () => {
  const unnamed: CheckedExtraction = { ...reply([stated(tape)]), po_number: missing };
  const choose = (emailText: string, extraction = unnamed) => run(po(tape), extraction, { poWasChosen: true, emailText });

  it.each([
    'tape 300 pcs at rs 40',
    'Everything as per PO. 300 pcs tape',
    'We confirm the order 1000 kg by 10 Jan',
    'Order 10 Jan tak ho jayega',
    'order 5,000 pcs, call 98765 43210',
  ])('is used, with a note, when the email names none: "%s"', (text) => {
    const result = choose(text);
    expect(result).toMatchObject({ status: 'ACCEPTED', reasons: [] });
    expect(codes(result.notes)).toEqual(['PO_ASSUMED']);
  });

  it.each([
    'PO-1043 tape 300 pcs',
    'PO 9999 tape 300 pcs',
    'Purchase order 9999: tape',
    'Purchase Order No. 9999',
    'Your order #9999 is confirmed',
    'order number is 9999',
    'PO ref: AB-9999',
    'Ref 9999/27',
    'Re: #9999',
  ])('is not used when the LLM missed a number in "%s"', (text) => {
    const result = choose(text);
    expect(codes(result.reasons)).toEqual(['PO_NUMBER_UNCLEAR']);
    expect(result).toMatchObject({ status: 'NEEDS_REVIEW', notes: [], lines: [{ actions: [] }] });
  });

  it('never replaces a PO number that is unclear or different', () => {
    for (const po_number of [unclear, found('PO-9999')]) {
      expect(choose('tape', { ...unnamed, po_number })).toMatchObject({ status: 'NEEDS_REVIEW', notes: [] });
    }
  });

  it('is not used for an email that nobody filed by hand', () => {
    const result = run(po(tape), unnamed, { emailText: 'tape 300 pcs' });
    expect(codes(result.reasons)).toEqual(['PO_NUMBER_MISSING']);
    expect(result.notes).toEqual([]);
  });

  it('does not hide other reasons', () => {
    const result = run(po(tape), unnamed, { poWasChosen: true, emailText: 'tape', safety: { ...safe, blocksAccept: true } });
    expect(result).toMatchObject({ status: 'NEEDS_REVIEW', notes: [{ code: 'PO_ASSUMED' }] });
  });
});

describe('matching lines', () => {
  it('sends unmentioned lines to review and still decides the others', () => {
    const result = run(three, reply([stated(three.lines[0]!), stated(label)]));
    expect(result.lines.map(({ status }) => status)).toEqual(['ACCEPTED', 'ACCEPTED', 'NEEDS_REVIEW']);
    expect(codes(result.lines[2]!.reasons)).toEqual(['NOT_CONFIRMED']);
    expect(result.status).toBe('NEEDS_REVIEW');
  });

  it('copies only into the lines that "as per PO" covers', () => {
    const result = run(three, reply([], listed('1', 'label')));
    expect(result.lines.map(({ status }) => status)).toEqual(['ACCEPTED', 'ACCEPTED', 'NEEDS_REVIEW']);
  });

  it.each(['7', 'glue', 'the big one'])('stops ACCEPT when the listed line "%s" is not on the PO', (name) => {
    const result = run(three, reply([], listed('1', name)));
    expect(codes(result.reasons)).toEqual(['LISTED_LINE_NOT_MATCHED']);
    expect(result.lines[0]?.status).toBe('NEEDS_REVIEW');
  });

  it('stops ACCEPT when an item is not on the PO', () => {
    const result = run(three, reply([onlyItem('glue', { qty: found('5') })], all));
    expect(codes(result.reasons)).toEqual(['ITEM_NOT_MATCHED']);
    expect(result.unmatched).toHaveLength(1);
    expect(result.lines.every(({ status }) => status === 'NEEDS_REVIEW')).toBe(true);
  });

  it.each([missing, unclear])('stops ACCEPT when a line has no clear item', (item) => {
    expect(codes(one(tape, { item }).reasons)).toEqual(['ITEM_NOT_MATCHED']);
  });

  it.each([
    ['turmeric', 'turmeric powder'],
    ['turmeric powder', 'turmeric'],
  ])('does not take "%s" for "%s"', (written, ordered) => {
    const [line] = one(poLine({ item: ordered, aliases: [] }), { item: found(written) }).lines;
    expect(line).toMatchObject({ status: 'NEEDS_REVIEW', actions: [], engineActions: ['ACCEPT'] });
    expect(codes(line!.reasons)).toEqual(['ITEM_NAME_PARTIAL']);
  });

  it('does not choose between two lines with the same item', () => {
    const twice = po(tape, { ...tape, lineNo: 4 });
    expect(run(twice, reply([stated(tape)])).status).toBe('NEEDS_REVIEW');
    expect(run(twice, reply([], listed('tape'))).lines.map(({ status }) => status)).toEqual(['NEEDS_REVIEW', 'NEEDS_REVIEW']);
  });

  it.each([
    ['a split delivery', [{ qty: found('150') }, { qty: found('150'), delivery_date: found('2027-01-07') }]],
    ['the same line twice', [{}, {}]],
  ])('sends %s to review', (_name, parts) => {
    const result = run(po(tape), reply(parts.map((part) => stated(tape, part)), all));
    expect(codes(result.lines[0]!.reasons)).toEqual(['SPLIT_DELIVERY']);
    expect(result.lines[0]).toMatchObject({ actions: [], copiedFields: [] });
  });
});

describe('substitution', () => {
  const offered = (quote: string) => ({ substitution: { status: 'found', value: true, quote } }) as const;

  it.each(['tape', 'brown tape', 'glue'])('is never accepted when "%s" is offered', (item) => {
    const result = one(tape, { item: found(item), ...offered('instead') });
    expect(result.lines[0]).toMatchObject({ status: 'EXCEPTION', actions: ['ESCALATE_BUYER'], substitute: item });
  });

  it('finds the replaced line in the words that offer it', () => {
    const line = stated(tape, { item: found('glue'), ...offered('glue instead of tape') });
    expect(run(three, reply([line])).lines[2]).toMatchObject({ substitute: 'glue', actions: ['ESCALATE_BUYER'] });
  });

  it.each(['another one instead', 'glue instead of tape and label'])('goes to review when "%s" fits no single line', (quote) => {
    const line = stated(tape, { item: found('glue'), ...offered(quote) });
    const result = run(three, reply([line], all));
    expect(codes(result.reasons)).toEqual(['SUBSTITUTION_NOT_PLACED']);
    expect(result.lines.every(({ status }) => status === 'NEEDS_REVIEW')).toBe(true);
  });

  it('is never filled in from the PO', () => {
    const line = onlyItem('brown tape', offered('brown tape instead'));
    const [result] = run(po(tape), reply([line], all)).lines;
    expect(result).toMatchObject({ status: 'NEEDS_REVIEW', copiedFields: [], actions: [] });
  });

  it('goes to review when it is unclear', () => {
    const substitution = { status: 'ambiguous', value: null, quote: 'x', problem: 'x' } as const;
    expect(codes(one(tape, { substitution }).lines[0]!.reasons)).toEqual(['SUBSTITUTION_UNCLEAR']);
  });
});

describe('values', () => {
  const fields = ['qty', 'uom', 'price', 'delivery_date'] as const;

  it.each(fields)('never accepts without a stated %s', (field) => {
    const [line] = one(tape, { [field]: missing }).lines;
    expect(line).toMatchObject({ status: 'NEEDS_REVIEW', actions: [], engineActions: null });
    expect(codes(line!.reasons)).toEqual(['FIELD_MISSING']);
  });

  it.each([...fields, 'currency'] as const)('never accepts or copies over an unclear %s', (field) => {
    for (const claim of [none, all]) {
      const [line] = run(po(tape), reply([stated(tape, { [field]: unclear })], claim)).lines;
      expect(line).toMatchObject({ status: 'NEEDS_REVIEW', actions: [], copiedFields: [] });
      expect(codes(line!.reasons)).toEqual(['FIELD_UNCLEAR']);
    }
  });

  it('lets a stated change win over a copied value', () => {
    const cases = [
      [{ price: found('42') }, ['ESCALATE_BUYER']],
      [{ qty: found('250'), uom: found('EA') }, ['ESCALATE_BUYER']],
      [{ uom: found('ROLL') }, ['EXCEPTION_UOM']],
    ] as const;
    for (const [change, actions] of cases) {
      expect(run(po(tape), reply([onlyItem('tape', change)], all)).lines[0]).toMatchObject({ status: 'EXCEPTION', actions });
    }
    const held = { ...tape, supplierPriceHold: true, critical: true };
    const changes = { price: found('40.10'), delivery_date: found('2027-01-12') };
    expect(run(po(held), reply([onlyItem('tape', changes)], all)).lines[0]?.actions).toEqual(['DISPUTE_PRICE', 'ESCALATE_PLANNER']);
  });

  it('never accepts another currency, even when the number fits', () => {
    for (const line of [stated(tape, { currency: found('USD') }), onlyItem('tape', { currency: found('USD') })]) {
      const [result] = run(po(tape), reply([line], all)).lines;
      expect(result).toMatchObject({ status: 'NEEDS_REVIEW', actions: [], engineActions: ['ACCEPT'] });
      expect(codes(result!.reasons)).toEqual(['CURRENCY_DIFFERS']);
    }
  });

  it('keeps an assumed EA marked, and never accepts it for another unit', () => {
    const uom = { ...found('EA'), assumed: true } as CheckedField;
    expect(one(tape, { uom }).lines[0]).toMatchObject({ status: 'ACCEPTED', values: { unit: { source: 'assumed' } } });
    expect(one(label, { uom }).lines[0]).toMatchObject({ status: 'EXCEPTION', actions: ['EXCEPTION_UOM'] });
  });

  it.each(['0', '1e3', '-5'])('sends the confirmed quantity "%s" to review', (quantity) => {
    expect(codes(one(tape, { qty: found(quantity) }).lines[0]!.reasons)).toContain('VALUE_INVALID');
  });

  it.each([{ packSize: '0' }, { unitPrice: '0' }, { quantity: '0' }])('sends invalid PO data to review: %o', (change) => {
    const result = run(po({ ...tape, ...change }), reply([stated(tape)]));
    expect(codes(result.lines[0]!.reasons)).toContain('PO_DATA_INVALID');
    expect(result.status).toBe('NEEDS_REVIEW');
  });
});

describe('under half of the ordered quantity', () => {
  const small = { ...tape, quantity: '10', packSize: '10' };

  it.each([
    ['5', 'EA', 'ACCEPTED'],
    ['4.99', 'EA', 'NEEDS_REVIEW'],
    ['4', 'EA', 'NEEDS_REVIEW'],
  ])('%s %s of 10 gives %s', (quantity, unit, status) => {
    const [line] = one(small, { qty: found(quantity), uom: found(unit) }).lines;
    expect(line).toMatchObject({ status, engineActions: ['ACCEPT'] });
    if (status === 'NEEDS_REVIEW') expect(codes(line!.reasons)).toEqual(['QUANTITY_UNDER_HALF']);
  });

  it('counts cases in the PO unit', () => {
    const cases = { ...tape, quantity: '100', packSize: '10' };
    const under = one(cases, { qty: found('4'), uom: found('CS') }).lines[0];
    expect(codes(under!.reasons)).toEqual(['QUANTITY_UNDER_HALF']);
    expect(under?.actions).toEqual(['ESCALATE_BUYER', 'EXCEPTION_UOM']);
    expect(one(cases, { qty: found('5'), uom: found('CS') }).lines[0]?.reasons).toEqual([]);
  });

  it('is skipped when the units cannot be compared', () => {
    expect(one(small, { qty: found('1'), uom: found('KG') }).lines[0]).toMatchObject({ actions: ['EXCEPTION_UOM'], reasons: [] });
  });
});

describe('delivery and stock', () => {
  const plan = { onHand: '500', dailyUsage: '20', safetyStock: '300', stockAsOf: '2027-03-01' };
  const late: PurchaseOrderLine = { ...tape, needDate: '2027-03-05', planning: plan };
  const on = (date: string, line = late) => one(line, { delivery_date: found(date) }).lines[0]!;

  it.each([
    ['2027-03-05', 'ACCEPTED', ['ACCEPT']],
    ['2027-03-10', 'ACCEPTED', ['ACCEPT']],
    ['2027-03-11', 'EXCEPTION', ['ESCALATE_PLANNER']],
    ['2027-06-30', 'EXCEPTION', ['ESCALATE_PLANNER']],
    ['2027-03-01', 'ACCEPTED', ['ACCEPT']],
  ])('delivery on %s gives %s', (date, status, actions) => {
    expect(on(date)).toMatchObject({ status, actions });
  });

  it('never accepts a delivery before the stock count', () => {
    expect(on('2027-02-28')).toMatchObject({ status: 'NEEDS_REVIEW', engineActions: null });
    expect(codes(on('2027-02-28').reasons)).toEqual(['DELIVERY_BEFORE_STOCK_DATE']);
    const old = { ...late, needDate: '2027-02-20' };
    expect(run(po(old), reply([], all)).lines[0]?.status).toBe('NEEDS_REVIEW');
  });

  it('never accepts without valid stock data', () => {
    expect(codes(on('2027-03-05', { ...late, planning: null }).reasons)).toEqual(['PLANNING_MISSING']);
    expect(codes(on('2027-03-05', { ...late, planning: { ...plan, onHand: '' } }).reasons)).toEqual(['PO_DATA_INVALID']);
    expect(codes(on('2027-03-05', { ...late, planning: { ...plan, stockAsOf: 'soon' } }).reasons)).toEqual(['PO_DATA_INVALID']);
  });
});

describe('what the email said about a line', () => {
  it('stays with the line when it cannot be decided, so the buyer can see the words', () => {
    const [unclearLine] = one(tape, { qty: unclear }).lines;
    expect(unclearLine?.values.quantity).toBeUndefined();
    expect(unclearLine?.stated[0]?.qty.quote).toBe('x');
    const split = run(po(tape), reply([stated(tape, { qty: found('150') }), stated(tape, { qty: found('150') })]));
    expect(split.lines[0]?.stated).toHaveLength(2);
    expect(run(three, reply([stated(three.lines[0]!)])).lines[1]?.stated).toEqual([]);
  });

  it('gives reasons in plain words, never as codes', () => {
    const results = [
      run(po({ ...tape, packSize: '0' }), reply([stated(tape)])),
      one(tape, { qty: found('0') }),
      run(po(tape), reply([stated(tape)]), { safety: { ...safe, flags: ['bank_change'], blocksAccept: true } }),
    ];
    for (const { reasons, lines } of results) {
      for (const { message } of [...reasons, ...lines.flatMap((line) => line.reasons)]) {
        expect(message).not.toMatch(/po\.|confirmation\.|_|packSize/);
      }
    }
  });
});
