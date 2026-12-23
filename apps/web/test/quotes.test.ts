import { readFileSync } from 'node:fs';
import { quoteAppears } from '@poguard/core';
import { describe, expect, it } from 'vitest';
import { cut, findQuote } from '../src/quotes.ts';

const found = (email: string, quote: string) => findQuote(email, quote).map(({ start, end }) => email.slice(start, end));

describe('findQuote', () => {
  it.each([
    ['exact words', 'rate is rs 162 per kg.', 'rs 162', ['rs 162']],
    ['another case, spacing and line breaks', 'Delivery\r\n  by  10 Jan', 'delivery by 10 jan', ['Delivery\r\n  by  10 Jan']],
    ['curly quotes and long dashes', 'It’s “ok” – fine', `It's "ok" - fine`, ['It’s “ok” – fine']],
    ['characters that grow when normalised', '① ﬁne, ½ kg ₹150', 'fine, 1⁄2 kg', ['ﬁne, ½ kg']],
    ['Hindi', 'हल्दी 1000 किलो', 'हल्दी 1000', ['हल्दी 1000']],
    ['every place', '40 tape at 40', '40', ['40', '40']],
    ['a whole number before a part of one', '1200 boxes, 200 rolls', '200', ['200']],
    ['a part of a word when nothing else fits', 'tape300pcs', '300', ['300']],
    ['nothing', 'tape 300', 'label', []],
    ['an empty quote', 'tape 300', '  ', []],
  ])('finds %s', (_name, email, quote, expected) => {
    expect(found(email, quote)).toEqual(expected);
  });

  it('agrees with the check in packages/core on every sample email', () => {
    const emails = JSON.parse(readFileSync(new URL('../../../data/seed/emails.json', import.meta.url), 'utf8')) as { text: string; replies: unknown }[];
    let count = 0;
    for (const { text, replies } of emails) {
      const strings: string[] = [];
      JSON.stringify(replies, (_key, value: unknown) => {
        if (typeof value === 'string') strings.push(value);
        return value;
      });
      for (const quote of strings) {
        expect(found(text, quote).length > 0, quote).toBe(quoteAppears(text, quote));
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(50);
  });
});

describe('cut', () => {
  it('never loses or adds a character, even when marks overlap', () => {
    const email = '<b>tape 300 pcs</b> at rs 40';
    const pieces = cut(email, [
      { tag: 'a', quote: 'tape 300 pcs' },
      { tag: 'b', quote: '300 pcs</b> at' },
      { tag: 'c', quote: 'not there' },
    ]);
    expect(pieces.map(({ text }) => text).join('')).toBe(email);
    expect(pieces.find(({ text }) => text === '300 pcs')?.tags).toEqual(['a', 'b']);
  });

  it('handles an empty email', () => {
    expect(cut('', [{ tag: 'a', quote: 'x' }])).toEqual([]);
  });
});
