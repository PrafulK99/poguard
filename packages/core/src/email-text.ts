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

/**
 * Every sentence the quote touches, normalised, wherever the quote is in the email.
 * A quote can be a few words, so the words that change its meaning may be just outside it.
 */
export function sentencesAround(email: string, quote: string): string[] {
  const text = normaliseText(email);
  const wanted = normaliseText(quote);
  if (wanted === '') return [];
  const found: string[] = [];
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
    const before = text.slice(0, at).split(/(?<=[.!?])\s/).at(-1) ?? '';
    const after = text.slice(at + wanted.length);
    const rest = /[.!?]$/.test(wanted) ? '' : (after.split(/(?<=[.!?])\s/)[0] ?? '');
    found.push(before + wanted + rest);
  }
  return found;
}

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
  const wanted = normaliseText(reference).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wanted === '') return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${wanted}(?![\\p{L}\\p{N}])`, 'u').test(normaliseText(text));
}
