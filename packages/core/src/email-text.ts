import { Dec } from './decimal.ts';

/** Same text, ignoring only case, spacing and the style of quotes and dashes. */
export function normaliseText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** True when the quote really is in the email. An empty quote never counts. */
export function quoteAppears(email: string, quote: string): boolean {
  const wanted = normaliseText(quote);
  return wanted !== '' && normaliseText(email).includes(wanted);
}

export interface QuotePlace {
  /** The whole sentence. Line breaks do not end it, and neither does the dot in "Rs. 150". */
  readonly sentence: string;
  /** The same, but it also ends at a line break or any dot. Use it for words that make a claim safe. */
  readonly line: string;
}

const SENTENCE_END = /(?<!\b(?:rs|nos?|approx|qty|dt|p\.o)\.)(?<=[.!?])\s+/g;
const LINE_END = /(?<=[.!?])\s+|\n/g;

/**
 * The text around the quote, normalised, for every place it is in the email.
 * A quote can be a few words, so the words that change its meaning may be just outside it.
 */
export function placesOfQuote(email: string, quote: string): QuotePlace[] {
  const text = email.split(/\r?\n/).map(normaliseText).join('\n');
  const wanted = normaliseText(quote);
  if (wanted === '') return [];
  const pattern = new RegExp(wanted.split(' ').map(escapeRegExp).join('\\s+'), 'g');
  return [...text.matchAll(pattern)].map((match) => {
    const around = (end: RegExp) => {
      const before = text.slice(0, match.index).split(end).at(-1) ?? '';
      const rest = text.slice(match.index);
      const stop = [...rest.matchAll(end)].find(({ index }) => index >= match[0].length);
      return (before + rest.slice(0, stop?.index)).replace(/\s+/g, ' ').trim();
    };
    return { sentence: around(SENTENCE_END), line: around(LINE_END) };
  });
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when the number is written in the text. "1,50,000" and "1.80" match 150000 and 1.8. */
export function numberAppears(text: string, value: string): boolean {
  const wanted = new Dec(value);
  const written = text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return written.some((part) => new Dec(part.replaceAll(',', '')).eq(wanted));
}

/** True when every word of the phrase is in the text, allowing for plurals. */
export function wordsAppear(text: string, phrase: string): boolean {
  const haystack = normaliseText(text);
  const words = normaliseText(phrase).split(' ');
  return words.every((word) => haystack.includes(word.length > 4 ? word.slice(0, -1) : word));
}

/** True when the reference is in the text as a whole word, so "1" does not match "1043". */
export function referenceAppears(text: string, reference: string): boolean {
  const wanted = escapeRegExp(normaliseText(reference));
  if (wanted === '') return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${wanted}(?![\\p{L}\\p{N}])`, 'u').test(normaliseText(text));
}
