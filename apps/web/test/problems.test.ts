import { describe, expect, it } from 'vitest';
import { describeChange, showPrice } from '../src/format.ts';
import { valueRows } from '../src/order/line-values.ts';
import { nextStep, problemsOf, stateOf } from '../src/problems.ts';
import { accepted, decided, message, OPEN_ORDERS, PO, statedLine } from './fixtures.ts';

const ordered = PO.lines[0]!;

describe('the inbox', () => {
  it('names the problem with the real values', () => {
    expect(problemsOf(message())).toEqual(['Price ₹162.00, PO says ₹150.00']);
    expect(nextStep(message())).toBe('Your decision');
    const dispute = decided({ actions: ['DISPUTE_PRICE'], findings: [{ ruleId: 'R2_PRICE_HOLD', action: 'DISPUTE_PRICE', reason: '' }] });
    expect(problemsOf(message({ lines: [dispute] }))).toEqual(['Price ₹162.00, held at ₹150.00']);
    expect(stateOf(message({ lines: [dispute] }))).toEqual({ label: 'Price dispute', tone: 'red' });
  });

  it('puts a safety problem before everything else', () => {
    const both = message({ status: 'NEEDS_REVIEW', safetyActions: ['REFUSE_ROUTE_VENDOR_MASTER'], reasons: [{ code: 'SAFETY_FLAG', message: '' }] });
    expect(problemsOf(both)).toEqual(['Asks to change bank details', 'Price ₹162.00, PO says ₹150.00']);
    expect(stateOf(both).tone).toBe('red');
  });

  it.each(OPEN_ORDERS)('never shows %s as accepted, or without a problem', (_name, open) => {
    expect(stateOf(open).label).not.toMatch(/accepted|decided|kept/i);
    expect(stateOf(open).tone).not.toBe('plain');
    expect(nextStep(open)).not.toMatch(/nothing|accept/i);
  });

  it('does not call an order finished when the buyer kept it open', () => {
    expect(stateOf(message({ reviewed: true })).label).toBe('Decided');
    expect(stateOf(message({ reviewed: true, keptOpen: true })).label).toBe('Kept open');
  });

  it('shows an accepted order as accepted, with no problem', () => {
    const order = message({ status: 'ACCEPTED', lines: [accepted()] });
    expect([stateOf(order).label, problemsOf(order), nextStep(order)]).toEqual(['Accepted', [], 'Nothing']);
  });
});

describe('the values of a line', () => {
  const rows = (line = decided()) => Object.fromEntries(valueRows(line, ordered, 'INR').map((row) => [row.label, row]));

  it('marks only the value with the problem, and says how far off it is', () => {
    const { Quantity, Delivery, ...rest } = rows();
    expect(rest['Unit price']).toMatchObject({ ordered: '₹150.00', problem: 'amber', confirmed: [{ text: '₹162.00', change: '8% higher', quotes: ['rs 162 per kg'] }] });
    expect(Quantity).toMatchObject({ problem: null, confirmed: [{ text: '1,000 kg', change: '' }] });
    expect(Delivery).toMatchObject({ problem: null });
  });

  it('marks copied values, so nobody thinks the supplier stated them', () => {
    const copied = { value: '150', source: 'po', quote: 'as per PO' } as const;
    expect(rows(accepted({ values: { ...accepted().values, unitPrice: copied } }))['Unit price']?.confirmed).toMatchObject([{ origin: 'From PO', quotes: ['as per PO'] }]);
  });

  it('shows what the email said when nothing could be decided', () => {
    const part = (qty: string, day: string) =>
      statedLine({
        qty: { status: 'found', value: qty, quote: `${qty} kg` },
        uom: { status: 'found', value: 'KG', quote: 'kg' },
        delivery_date: { status: 'found', value: day, quote: 'on 5 Jan' },
        price: { status: 'ambiguous', value: null, quote: 'about 150', problem: 'x' },
      });
    const split = rows(decided({ values: {}, findings: [], reasons: [{ code: 'SPLIT_DELIVERY', message: '' }], stated: [part('600', '2027-01-05'), part('400', '2027-01-10')] }));
    expect(split['Quantity']?.confirmed.map(({ text }) => text)).toEqual(['600 kg', '400 kg']);
    expect(split['Unit price']).toMatchObject({ problem: 'amber', confirmed: [{ text: 'Not clear', quotes: ['about 150'] }, { text: 'Not clear' }] });
    const silent = rows(decided({ values: {}, findings: [], reasons: [{ code: 'NOT_CONFIRMED', message: '' }] }));
    expect(silent['Delivery']).toMatchObject({ problem: 'amber', confirmed: [{ text: 'Not stated', quotes: [] }] });
  });

  it('does not work out a difference between two units or currencies', () => {
    const values = { ...decided().values, unit: { value: 'CS', source: 'email', quote: 'cases' }, currency: { value: 'USD', source: 'email', quote: 'usd' } } as const;
    for (const { confirmed } of Object.values(rows(decided({ values }))).slice(0, 2)) expect(confirmed[0]?.change).toBe('');
  });
});

it('shows prices and differences plainly', () => {
  expect([showPrice('12.2', 'INR'), showPrice('0.125', 'INR'), showPrice('150000', 'INR')]).toEqual(['₹12.20', '₹0.125', '₹1,50,000.00']);
  expect(describeChange('date', '2027-01-12', '2027-01-20')).toBe('8 days late');
  expect(describeChange('date', '2027-01-10', '2027-01-09')).toBe('1 day early');
  expect(describeChange('quantity', '1000', '600')).toBe('40% less');
  expect(describeChange('price', '10000', '10001')).toBe('under 0.1% higher');
  expect(describeChange('price', '150', '150.00')).toBe('');
});
