import { describe, expect, it } from 'vitest';
import {
  checkExtraction,
  rawExtractionSchema,
  type CheckedField,
  type RawExtraction,
} from '../src/index.ts';

type RawLine = RawExtraction['lines'][number];
type RawField = RawLine['item'];

const missing: RawField = { status: 'missing', value: null, quote: null };
const found = (value: string, quote: string): RawField => ({ status: 'found', value, quote });

const rawLine = (changes: Partial<RawLine> = {}): RawLine => ({
  item: missing,
  qty: missing,
  uom: missing,
  price: missing,
  currency: missing,
  delivery_date: missing,
  substitution: { value: false, quote: null },
  ...changes,
});

const raw = (changes: Partial<RawExtraction> = {}): RawExtraction => ({
  po_number: missing,
  confirms_po_as_is: { scope: 'none', lines: [], quote: null },
  lines: [],
  ...changes,
});

const check = (text: string, changes: Partial<RawExtraction>, receivedAt = '2026-12-23') =>
  checkExtraction(raw(changes), { text, receivedAt });

/** Checks one field of one line. A quantity is added so the line is never dropped. */
function field<K extends keyof RawLine>(text: string, name: K, value: RawLine[K]) {
  const line = check(`${text} (7 pcs)`, { lines: [rawLine({ qty: found('7', '7 pcs'), [name]: value })] }).lines[0];
  if (!line) throw new Error('the line was dropped');
  return line[name];
}

const value = (checked: CheckedField | CheckedField<boolean>) => checked.value ?? checked.status;

describe('quotes', () => {
  it('keeps a value that its quote backs up', () => {
    expect(field('Rate is 150 rs/kg', 'price', found('150', '150 rs/kg'))).toEqual({
      status: 'found',
      value: '150',
      quote: '150 rs/kg',
    });
  });

  it('ignores differences in case, spacing and line breaks', () => {
    expect(value(field('Rate  is\r\n150 rs', 'price', found('150', 'rate is 150 RS')))).toBe('150');
  });

  it.each([
    ['is not in the email', found('150', 'rate 150 confirmed')],
    ['is empty', found('150', '')],
    ['is null', { status: 'found', value: '150', quote: null } as const],
    ['does not contain the number', found('165', 'Rate is 150')],
    ['contains it only inside a longer number', found('15', 'Rate is 150')],
  ])('marks a value ambiguous when the quote %s', (_name, claim) => {
    expect(field('Rate is 150', 'price', claim)).toMatchObject({ status: 'ambiguous', value: null });
  });

  it('never keeps a value the LLM called missing or ambiguous', () => {
    const quote = 'Rate is 150';
    expect(field(quote, 'price', { status: 'missing', value: '150', quote }).value).toBeNull();
    expect(field(quote, 'price', { status: 'ambiguous', value: '150', quote }).status).toBe('ambiguous');
    expect(field(quote, 'price', { status: 'found', value: null, quote }).status).toBe('ambiguous');
  });
});

describe('numbers', () => {
  it.each([
    ['1,000 kg', '1000'],
    ['1,50,000 pcs', '150000'],
    ['1.80 per kg', '1.80'],
    ['1.80 per kg', '1.8'],
    ['800kg only', '800'],
  ])('reads "%s" as %s', (text, number) => {
    expect(value(field(text, 'price', found(number, text)))).toBe(number);
  });

  it.each(['1,000', '-5', 'ten', '1e3'])('rejects the value "%s"', (number) => {
    expect(field(`Send ${number} now`, 'price', found(number, `Send ${number} now`)).status).toBe('ambiguous');
  });

  it('sends converted numbers to a human', () => {
    expect(field('1.5 ton', 'price', found('1500', '1.5 ton')).status).toBe('ambiguous');
  });
});

describe('units', () => {
  const unit = (text: string, uom: RawField) =>
    check(text, { lines: [rawLine({ qty: found('300', text), uom })] }).lines[0]?.uom;

  it.each([
    ['300 pcs', 'pcs', 'EA'],
    ['300 Nos.', 'Nos.', 'EA'],
    ['300 rolls', 'rolls', 'ROLL'],
    ['300 KGS', 'KGS', 'KG'],
    ['300 cases', 'cases', 'CS'],
  ])('reads "%s" as a stated unit', (text, written, expected) => {
    expect(unit(text, found(written, text))).toEqual({ status: 'found', value: expected, quote: text });
  });

  it('assumes EA for a plain count and marks it', () => {
    expect(unit('tape 300', missing)).toEqual({ status: 'found', value: 'EA', quote: 'tape 300', assumed: true });
  });

  it.each([
    '200 label rolls',
    '200 rolls',
    '5 boxes',
    '5000 carton boxes',
    '200 of your best label rolls',
    '200 (rolls)',
    '200rolls',
    '200 bori',
    '200 peti',
    '200 रोल',
    'Label rolls 200',
    'We have 1,000 bags',
  ])('never assumes EA for "%s"', (text) => {
    const number = text.match(/[\d,]+/)![0].replace(',', '');
    const uom = check(text, { lines: [rawLine({ qty: found(number, text) })] }).lines[0]?.uom;
    expect(uom).toMatchObject({ status: 'ambiguous', value: null });
    expect(uom).not.toHaveProperty('assumed');
  });

  it('looks in the email, not only at the words the LLM quotes', () => {
    const uom = check('Sending 200 label rolls', { lines: [rawLine({ qty: found('200', '200') })] }).lines[0]?.uom;
    expect(uom).toMatchObject({ status: 'ambiguous', problem: '"rolls" may be the unit' });
  });

  it('looks at the item name too', () => {
    const line = rawLine({ item: found('label roll', 'Label roll'), qty: found('200', '200') });
    expect(check('Label roll: qty is 200', { lines: [line] }).lines[0]?.uom.status).toBe('ambiguous');
  });

  it('keeps a unit the LLM did read', () => {
    expect(unit('200 label rolls', found('rolls', '200 label rolls'))?.value).toBe('ROLL');
  });

  it.each([
    'tape 300',
    'label rolls 200 and tape 300',
    'tape 300, label rolls 200',
    'tape 300 no change',
    'tape 300 can be sent',
    'tape 300 at 40 per roll',
  ])('still assumes EA for the 300 in "%s"', (text) => {
    const uom = check(text, { lines: [rawLine({ qty: found('300', '300') })] }).lines[0]?.uom;
    expect(uom).toMatchObject({ value: 'EA', assumed: true });
  });

  it('assumes nothing without a quantity', () => {
    const line = check('tape at 40', { lines: [rawLine({ price: found('40', 'at 40') })] }).lines[0];
    expect(line?.uom.status).toBe('missing');
  });

  it('assumes nothing when the unit is unclear or unknown', () => {
    expect(unit('300 bori', found('bori', '300 bori'))?.status).toBe('ambiguous');
    expect(unit('300 boxes', found('boxes', '300 boxes'))?.status).toBe('ambiguous');
    expect(unit('300 of them', { status: 'ambiguous', value: null, quote: '300 of them' })?.status).toBe('ambiguous');
  });
});

describe('currency', () => {
  it.each([
    ['150 rs/kg', 'INR'],
    ['Rs.150', 'INR'],
    ['₹150', 'INR'],
    ['150/- only', 'INR'],
    ['USD 1.80', 'USD'],
    ['$1.80', 'USD'],
    ['AED 7', 'AED'],
  ])('reads "%s" as %s', (text, code) => {
    expect(value(field(text, 'currency', found(code, text)))).toBe(code);
  });

  it.each([
    ['rs', '150 rs/kg', 'INR'],
    ['Rs.', 'Rs.150', 'INR'],
    ['₹', '₹150', 'INR'],
    ['rupees', '150 rupees', 'INR'],
    ['$', '$1.80', 'USD'],
    ['usd', 'USD 1.80', 'USD'],
  ])('turns the LLM answer "%s" for "%s" into %s', (answer, text, code) => {
    expect(value(field(text, 'currency', found(answer, text)))).toBe(code);
  });

  it.each([
    ['rs', 'USD 1.80'],
    ['rs', '150/kg'],
    ['rs or usd', '150 rs or 2 usd'],
    ['kg', '150 rs/kg'],
  ])('stays ambiguous for the LLM answer "%s" when the email says "%s"', (answer, text) => {
    expect(field(text, 'currency', found(answer, text)).status).toBe('ambiguous');
  });

  it.each([
    ['150/kg', 'INR'],
    ['USD 1.80', 'INR'],
    ['two years', 'INR'],
  ])('does not believe that "%s" is %s', (text, code) => {
    expect(field(text, 'currency', found(code, text)).status).toBe('ambiguous');
  });
});

describe('delivery date', () => {
  const date = (text: string, claimed: string, receivedAt = '2026-12-23') =>
    value(
      check(text, { lines: [rawLine({ delivery_date: found(claimed, text) })] }, receivedAt).lines[0]!
        .delivery_date,
    );

  it.each([
    ['by 10 Jan', '2027-01-10', '2027-01-10'],
    ['by 10 Jan', '2026-01-10', '2027-01-10'],
    ['by 10th January', '2027-01-10', '2027-01-10'],
    ['by Jan 10', '2027-01-10', '2027-01-10'],
    ['on 23 Dec', '2026-12-23', '2026-12-23'],
    ['on 24 Dec', '2027-12-24', '2026-12-24'],
    ['on 10 Jan 2028', '2027-01-10', '2028-01-10'],
    ['on 2027-01-10', '2027-01-10', '2027-01-10'],
    ['on 13/01/2027', '2027-01-13', '2027-01-13'],
    ['12 Jan instead of 8 Jan', '2027-01-12', '2027-01-12'],
  ])('"%s" claimed as %s gives %s', (text, claimed, expected) => {
    expect(date(text, claimed)).toBe(expected);
  });

  it.each([
    ['another day', 'by 10 Jan', '2027-01-11'],
    ['another month', 'by 10 Jan', '2027-02-10'],
    ['words only', 'after the holidays', '2027-01-04'],
    ['a relative day', 'next Friday', '2027-01-01'],
    ['a date that can be read two ways', 'on 10/01/2027', '2027-01-10'],
    ['a day that does not exist', 'on 30 Feb', '2027-02-30'],
    ['not a date', 'by 10 Jan', '10 Jan'],
  ])('is ambiguous for %s', (_name, text, claimed) => {
    expect(date(text, claimed)).toBe('ambiguous');
  });
});

describe('PO number', () => {
  const po = (text: string, claimed: string, quote = text) =>
    value(check(text, { po_number: found(claimed, quote) }).po_number);

  it.each([
    ['Re: PO-1042', 'PO-1042', 'PO-1042'],
    ['Re PO1042', 'PO1042', 'PO-1042'],
    ['PO no. 1042', '1042', 'PO-1042'],
    ['po 1042 and PO-1042', 'PO 1042', 'PO-1042'],
    ['PO-2026-1042', 'PO-2026-1042', 'PO-2026-1042'],
    ['P.O. 1042', 'P.O. 1042', 'PO-1042'],
    ['PO-1042. We received the PO. 1000 kg ok', 'PO-1042', 'PO-1042'],
  ])('reads "%s"', (text, claimed, expected) => {
    expect(po(text, claimed)).toBe(expected);
  });

  it('is ambiguous when wrong, or when the email names two', () => {
    expect(po('Re: PO-1042', 'PO-1043')).toBe('ambiguous');
    expect(po('PO-1042 replaces PO-1041', 'PO-1042')).toBe('ambiguous');
  });
});

describe('items and lines', () => {
  it('accepts the singular of an item in the email, but not another item', () => {
    expect(value(field('5000 carton boxes', 'item', found('carton box', '5000 carton boxes')))).toBe('carton box');
    expect(field('haldi 1000 kg', 'item', found('turmeric', 'haldi 1000 kg')).status).toBe('ambiguous');
  });

  it('drops a line with no details, but keeps one with an unclear detail', () => {
    const item = found('tape', 'tape ok');
    const unclear = { status: 'ambiguous', value: null, quote: 'a bit later' } as const;
    const { lines } = check('tape ok, a bit later', {
      lines: [rawLine({ item }), rawLine({ item, delivery_date: unclear })],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.delivery_date.status).toBe('ambiguous');
  });

  it('keeps a substitution, and never turns an unproven one into "no"', () => {
    const line = (quote: string) =>
      check('We send powder instead', { lines: [rawLine({ substitution: { value: true, quote } })] }).lines[0];
    expect(line('powder instead')?.substitution).toMatchObject({ status: 'found', value: true });
    expect(line('something else')?.substitution.status).toBe('ambiguous');
  });
});

describe('confirms_po_as_is', () => {
  const confirms = (text: string, claim: RawExtraction['confirms_po_as_is'], lines: RawLine[] = []) =>
    check(text, { confirms_po_as_is: claim, lines }).confirms_po_as_is;

  it('accepts "all" and "listed" when the quote is real', () => {
    const all = { scope: 'all', lines: [], quote: 'Everything is confirmed' } as const;
    expect(confirms('Everything is confirmed.', { ...all, lines: [] })).toEqual(all);
    const quote = 'Lines 1 and 2 as per PO';
    expect(confirms(`${quote}.`, { scope: 'listed', lines: ['1', '2'], quote })).toEqual({
      scope: 'listed',
      lines: ['1', '2'],
      quote,
    });
  });

  it.each([
    ['the quote is made up', 'Thanks', { scope: 'all', lines: [], quote: 'All confirmed' }],
    ['there is no quote', 'All confirmed', { scope: 'all', lines: [], quote: null }],
    ['the email makes an exception', 'All confirmed. Except line 2.', { scope: 'all', lines: [], quote: 'All confirmed' }],
    ['a reference is not in the quote', 'Lines 1-3 as per PO', { scope: 'listed', lines: ['1', '2', '3'], quote: 'Lines 1-3 as per PO' }],
    ['a reference is only part of a number', 'PO 1043 confirmed', { scope: 'listed', lines: ['1'], quote: 'PO 1043 confirmed' }],
  ] as const)('confirms nothing when %s', (_name, text, claim) => {
    const result = confirms(text, { ...claim, lines: [...claim.lines] });
    expect(result).toMatchObject({ scope: 'none', lines: [] });
    expect(result.problem).toBeTruthy();
    expect(result.needsReview).toBe(true);
  });

  it.each([
    'Same as last time.',
    'Everything as per previous order.',
    'All terms same as our last PO.',
    'All items same as before.',
    'We will supply everything as usual.',
    'Sab kuch pehle jaisa hi rahega.',
    'Sab pahle jaisa.',
    'Pichle order jaisa hi bhej denge.',
    'Pichli baar jaisa.',
    'Sab pehle ki tarah.',
  ])('confirms nothing for "%s"', (text) => {
    for (const claim of [
      { scope: 'all' as const, lines: [] },
      { scope: 'listed' as const, lines: [text.split(' ')[0]!] },
    ]) {
      expect(confirms(`Hello sir,\n\n${text}\n\nThanks`, { ...claim, quote: text })).toEqual({
        scope: 'none',
        lines: [],
        quote: text,
        problem: 'It refers to an earlier order, not to this PO',
        needsReview: true,
      });
    }
  });

  it('looks at the whole sentence, not only the words the LLM quotes', () => {
    const claim = { scope: 'all' as const, lines: [], quote: 'everything is confirmed' };
    expect(confirms('Same as last time, everything is confirmed.', claim).needsReview).toBe(true);
    expect(confirms('Everything is confirmed\nlike the previous order.', claim).needsReview).toBe(true);
    expect(confirms('Everything is confirmed. Noted. Everything is confirmed as before.', claim).needsReview).toBe(true);
  });

  it.each([
    'Everything is confirmed as per PO.',
    'Sab ok, 5 Jan se pehle bhej denge.',
    'Everything is confirmed. Our bank details are the same as before.',
    'Please ignore my previous email. Everything is confirmed.',
    'Everything is confirmed. It will reach you at the last minute.',
  ])('still accepts "%s"', (text) => {
    const quote = text.startsWith('Sab') ? 'Sab ok' : 'Everything is confirmed';
    const line = rawLine(text.includes('5 Jan') ? { delivery_date: found('2027-01-05', '5 Jan') } : {});
    const result = confirms(text, { scope: 'all', lines: [], quote }, [line]);
    expect(result).toEqual({ scope: 'all', lines: [], quote });
  });

  const ownTerms = {
    scope: 'none',
    lines: [],
    problem: 'It confirms only the terms it states',
    needsReview: true,
  };

  it.each([
    ['We confirm the order for 500 kg at 90 rs/kg.', 'We confirm the order'],
    ['We confirm the order at Rs. 90.', 'We confirm the order'],
    ['We confirm the order for 500 kg.', 'We confirm the order for 500 kg'],
    ['Order confirmed for five hundred kg.', 'Order confirmed'],
    ['We confirm PO-1042, 500 kg by 10 Jan.', 'We confirm PO-1042'],
    ['We confirm all 500 kg at 90.', 'We confirm'],
    ['First of all, we confirm 500 kg.', 'we confirm'],
    ['We confirm the order for 500 kg\nAll documents will follow', 'We confirm the order'],
    ['We confirm the order for 500 nos. All documents will follow.', 'We confirm the order'],
  ])('confirms only the stated terms for "%s"', (text, quote) => {
    expect(confirms(text, { scope: 'all', lines: [], quote })).toEqual({ ...ownTerms, quote });
  });

  it('applies to listed lines too', () => {
    const quote = 'Line 1 confirmed at 90 rs';
    expect(confirms(quote, { scope: 'listed', lines: ['1'], quote })).toEqual({ ...ownTerms, quote });
  });

  it.each([
    ['All items confirmed, 500 kg at 90.', 'confirmed'],
    ['Everything is confirmed, 500 kg at 90.', 'Everything is confirmed'],
    ['Sab ok hai, 500 kg at 90.', 'Sab ok hai'],
    ['Confirmed as per PO, 500 kg at 90.', 'Confirmed'],
    ['Confirmed as per your PO-1042, 500 kg at 90.', 'Confirmed'],
    ['All 3 items confirmed.', 'All 3 items confirmed'],
    ['PO-1042 is confirmed, delivery by 10 Jan 2027.', 'PO-1042 is confirmed'],
    ['We confirm the order. Price is 90.', 'We confirm the order.'],
  ])('still accepts the whole order for "%s"', (text, quote) => {
    const line = rawLine({
      ...(text.includes('500') ? { qty: found('500', '500') } : {}),
      ...(text.includes('90') ? { price: found('90', '90') } : {}),
      ...(text.includes('10 Jan') ? { delivery_date: found('2027-01-10', '10 Jan') } : {}),
    });
    expect(confirms(text, { scope: 'all', lines: [], quote }, [line])).toEqual({ scope: 'all', lines: [], quote });
  });

  describe('values that no line accounts for', () => {
    const quote = 'Everything is confirmed as per PO';
    const claim = { scope: 'all' as const, lines: [], quote };
    const withText = (text: string, lines: RawLine[] = []) =>
      confirms(`Subject: PO-1043\n\n${quote}. ${text}`, claim, lines);
    const tape = rawLine({ item: found('tape', 'tape'), qty: found('300', '300'), price: found('40', '40') });

    it.each([
      ['a changed quantity', 'Only carton box will be 4800 pcs.', '4800'],
      ['a changed price', 'Tape rate is now 44.', '44'],
      ['a price with paise', 'Tape rate is now Rs.44.50/-', '44.50'],
      ['a grouped number', 'Carton 1,50,000 only.', '1,50,000'],
      ['a number in thousands', 'Carton 5k only.', '5'],
      ['a number in words', 'Carton only five hundred.', 'hundred'],
      ['a small number with a unit', 'Label only ten rolls.', 'ten'],
      ['half', 'Can send half only.', 'half'],
      ['another script', 'Carton ४८०० only.', '४८००'],
      ['a number after a date', 'Tape by 10 Jan 4800 pcs.', '4800, 10 jan'],
      ['a number that could be a year', 'Tape by 10 Jan 2027 pcs.', '2027, 10 jan'],
      ['a price after a month', 'Rate from Jan 12 rs.', '12, jan'],
      ['"may" as a verb', 'Tape rate 30 may change.', '30'],
      ['a price per item', 'Price per item 12.', '12'],
      ['a quantity after a line number', 'Line 2 200 rolls.', '200'],
      ['a quantity beside "line"', 'Line 12 rolls.', '12'],
      ['a number that starts its line', 'Rate is\n40. Thanks', '40'],
      ['a number after a phone number', 'Call 98765 43210 48 of tape.', '48'],
      ['the old value of a change', 'Tape rate 44 instead of 40.', '44, 40'],
      ['a changed date', 'Tape on 12 Jan.', '12 jan'],
      ['a date with the month first', 'Tape by January 12th.', 'january 12th'],
      ['a date with its year', 'Tape on 12 Jan 2027.', '12 jan 2027'],
      ['a date in figures', 'Tape on 13/01/2027.', '13/01/2027'],
      ['a date that can be read two ways', 'Tape on 10/01/2027.', '10/01/2027'],
      ['a date with no year in figures', 'Tape on 12/01.', '12, 01'],
      ['a day without its month', 'Tape by the 12th.', '12'],
      ['a month without a day', 'Tape by end of January.', 'january'],
      ['the month of May', 'Tape in May.', 'in may'],
      ['a dispatch date', 'We will dispatch everything on 4 January.', '4 january'],
      ['two dates', 'Carton by 5 Jan and tape by 12 Jan.', '5 jan, 12 jan'],
    ])('copies nothing for %s', (_name, text, numbers) => {
      expect(withText(text)).toEqual({
        scope: 'none',
        lines: [],
        quote,
        problem: `No line accounts for this quantity, price or date: ${numbers}`,
        needsReview: true,
      });
    });

    it.each([
      ['PO numbers', 'Our ref is PO 1043, order no. 1043.'],
      ['line numbers', 'Lines 1, 2 and 3 are packed. Line 2 goes first. Item no. 3 is ready.'],
      ['a range of lines', 'Lines 1-3 are packed.'],
      ['counts of lines', 'All 3 items are packed. All three items are ready.'],
      ['list numbers', '\n1. Carton box ok\n2. Label roll ok\n3) Tape ok'],
      ['phone numbers', 'Call 98765 43210 or +91 98765-43210. Mobile: 9876543210'],
      ['account numbers', 'A/c: TEST-991234567800, IFSC: EXAM0004567. Account number 123456789'],
      ['words that are not quantities', 'Only one change, all three trucks are ready.'],
    ])('ignores %s', (_name, text) => {
      expect(withText(text)).toEqual(claim);
    });

    it('accepts numbers that a line holds, however they are written', () => {
      expect(withText('Tape 300 pcs at Rs. 40.00.', [tape])).toEqual(claim);
    });

    it('needs one value for each time a number is written', () => {
      expect(withText('Tape 300 at 40, label 300.', [tape]).problem).toContain(': 300');
      expect(withText('Tape 40 at 40.', [rawLine({ price: found('40', '40') })]).problem).toContain(': 40');
    });

    const due = (date: string, quote: string) => rawLine({ delivery_date: found(date, quote) });

    it('accepts dates that lines hold, however they are written', () => {
      const text = 'Carton by 5 Jan, label by 8th January 2027, tape Jan 12, glue on 13/01/2027, foil 2027-01-10.';
      const lines = [
        due('2027-01-05', '5 Jan'),
        due('2027-01-08', '8th January 2027'),
        due('2027-01-12', 'Jan 12'),
        due('2027-01-13', '13/01/2027'),
        due('2027-01-10', '2027-01-10'),
      ];
      expect(withText(text, lines)).toEqual(claim);
      expect(withText('By 5 Jan carton box, label by 5 Jan.', [lines[0]!, lines[0]!])).toEqual(claim);
      expect(withText('First two items by 5 Jan.', [lines[0]!, lines[0]!])).toEqual(claim);
    });

    it('needs one line for each time a date is written, and the right date', () => {
      const carton = due('2027-01-05', '5 Jan');
      expect(withText('Carton by 5 Jan, tape by 5 Jan.', [carton]).problem).toContain(': 5 jan');
      expect(withText('Carton by 5 Jan, tape by 12 Jan.', [carton]).problem).toContain(': 12 jan');
      expect(withText('Carton by 5 Jan, tape by 5 Feb.', [carton]).problem).toContain(': 5 feb');
    });

    it('does not count a date that code rejected', () => {
      const wrong = due('2027-01-12', 'on 10 Jan');
      expect(withText('Tape on 10 Jan.', [wrong]).needsReview).toBe(true);
    });

    it('does not count a value that code rejected', () => {
      const wrong = rawLine({ qty: found('5000', 'carton 4800') });
      expect(withText('Only carton 4800.', [wrong]).needsReview).toBe(true);
    });

    it('covers listed lines too', () => {
      const text = 'Lines 1 and 2 as per PO. Tape 250 pcs.';
      const listed = { scope: 'listed' as const, lines: ['1', '2'], quote: 'Lines 1 and 2 as per PO' };
      expect(confirms(text, listed)).toMatchObject({ scope: 'none', needsReview: true });
      expect(confirms(text, listed, [rawLine({ qty: found('250', '250') })])).toEqual(listed);
    });

    it('does not take a quantity after "PO" for a PO number', () => {
      const text = 'Everything is confirmed as per PO 200 rolls.';
      expect(confirms(text, claim).problem).toBe('No line accounts for this quantity, price or date: 200');
    });

    it('trusts no PO number when the email names two, because one may be a quantity', () => {
      expect(withText('Label as per PO 200.').problem).toContain('200');
    });
  });

  it('does not take line numbers for quantities', () => {
    const quote = 'Lines 1 and 2 are confirmed';
    const claim = { scope: 'listed' as const, lines: ['1', '2'], quote };
    expect(confirms(`${quote}.`, claim)).toEqual(claim);
  });

  it('rejects output where scope and lines disagree', () => {
    const parse = (scope: 'none' | 'all' | 'listed', lines: string[]) =>
      rawExtractionSchema.safeParse(raw({ confirms_po_as_is: { scope, lines, quote: 'x' } })).success;
    expect(parse('listed', ['1'])).toBe(true);
    expect(parse('all', [])).toBe(true);
    expect(parse('listed', [])).toBe(false);
    expect(parse('all', ['1'])).toBe(false);
    expect(parse('none', ['1'])).toBe(false);
  });
});
