import { writtenDates, type WrittenDate } from './dates.ts';
import { Dec } from './decimal.ts';
import { findPoNumbers } from './po-number.ts';
import { startsWithMeasure } from './units.ts';

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?';
const YEAR = '(?:,?[ \\t]+(\\d{4})(?!\\d|[.,]\\d))?';
const DATES = [
  new RegExp(`(?<![\\d.,])${DAY}[ \\t-]*(?:of[ \\t]+)?${MONTH}\\b\\.?${YEAR}`, 'g'),
  new RegExp(`\\b${MONTH}\\.?[ \\t]+${DAY}(?![\\d]|[.,]\\d)${YEAR}`, 'g'),
  /(?<![\d.,])(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|[12]\d|3[01])[/.-](\d{4})(?!\d)/g,
  /(?<![\d.,])(\d{4})-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g,
];

/** A month with no day, such as "end of January". "may" is usually a verb, so it needs a word before it. */
const MONTH_ONLY = new RegExp(
  `\\b(?!may\\b)${MONTH}\\b|\\b(?:in|by|of|mid|end|early|late|till|until|from|before|after)[ \\t-]+may\\b`,
  'g',
);

const ACCOUNT_NUMBERS = [
  /\b(?:a\/c|account|acct)[ \t]*(?:number|no\.?|#)?[ \t]*[:-]?[ \t]*[a-z-]*\d{6,}/g,
  /\b[a-z]{4}0[a-z\d]{6}\b/g,
];
const PHONE_NUMBERS = [
  /\b(?:phone|ph|mobile|mob|tel|call|whatsapp|contact|cell)\b[^\d\n+]{0,15}(?:\+91[ -]?|91[ -]|0)?\d(?:[ -]?\d){9}(?!\d)/g,
  /\+91[ -]?\d(?:[ -]?\d){9}(?!\d)/g,
  // No order has a ten-digit quantity or price, so this is a phone or account number.
  /(?<![\d.,])\d{10,18}(?![\d]|[.,]\d)/g,
];

const LINE_NO = '(?:[1-9]|1\\d|20)(?![\\d]|[.,]\\d)';
const LINE_NUMBERS = [
  new RegExp(`\\blines[ \\t]+${LINE_NO}(?:-|[ \\t]+to[ \\t]+)${LINE_NO}`, 'g'),
  new RegExp(`\\blines[ \\t]+${LINE_NO}(?:,[ \\t]*${LINE_NO})*(?:,?[ \\t]*(?:and|aur|or|&)[ \\t]*${LINE_NO})?`, 'g'),
  // "per item 12" is a price, so "item" needs "no." to name a line.
  new RegExp(`\\b(?:line[ \\t]*(?:no\\.?|number|#)?|item[ \\t]*(?:no\\.?|number|#))[ \\t]*${LINE_NO}`, 'g'),
  /\b(?:all|sab|these|the|first|last|other)[ \t]+[1-9][ \t]+(?:line[ \t]+)?(?:items|lines)\b/g,
];

const LARGE_NUMBER_WORD =
  /\b(?:twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|lakhs?|lacs?|crores?|millions?|dozens?|half|sau|haz+a+r|a+dha|pachas)\b/g;
/** Harmless in "all three items" and "one change", so these count only beside a unit. */
const SMALL_NUMBER_WORD =
  /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|ek|teen|cha+r|pa+nch|das|bees)\b/g;

/** What the extracted lines hold. Dates are YYYY-MM-DD. */
export interface Accounted {
  readonly numbers: readonly string[];
  readonly dates: readonly string[];
}

/**
 * Quantities, prices and dates in the email that no extracted line holds.
 * The LLM may have missed them, so "as per PO" must not fill that line from the PO.
 *
 * It leaves out PO numbers, line numbers, phone and account numbers, but only when that is the
 * clear reading. Everything else counts, so a mistake here sends an order to a human. Every date
 * counts, even a dispatch date, because it does not say when the goods arrive.
 * A value written twice needs two lines, because the second may belong to a line the LLM missed.
 */
export function findUnaccounted(email: string, receivedAt: string, accounted: Accounted): string[] {
  const { text, dates } = readEmail(email.normalize('NFKC').toLowerCase(), Number(receivedAt.slice(0, 4)));
  const left = accounted.numbers.map((value) => new Dec(value));
  const digits = (text.match(/\d+(?:,\d+)*(?:\.\d+)?/g) ?? []).filter((written) => {
    const value = new Dec(written.replaceAll(',', ''));
    const index = left.findIndex((candidate) => candidate.eq(value));
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
  const smallWords = [...text.matchAll(SMALL_NUMBER_WORD)]
    .filter((match) => startsWithMeasure(text.slice(match.index + match[0].length)))
    .map((match) => match[0]);
  // Digits of other scripts are never read as values, so they can only be unaccounted for.
  return [
    ...digits,
    ...(text.match(LARGE_NUMBER_WORD) ?? []),
    ...smallWords,
    ...(text.match(/[^\P{Nd}\d]+/gu) ?? []),
    ...unaccountedDates(dates, accounted.dates),
    ...(text.match(MONTH_ONLY) ?? []),
  ];
}

function unaccountedDates(written: readonly string[], accounted: readonly string[]): string[] {
  const left = [...accounted];
  return written.filter((text) => {
    const [date, ...others] = writtenDates(text);
    // "10/01/2027" can be two dates, so no line can be said to hold it.
    const index = date && others.length === 0 ? left.findIndex((value) => isSameDate(value, date)) : -1;
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}

function isSameDate(value: string, { day, month, year }: WrittenDate): boolean {
  const parts = value.split('-').map(Number);
  return parts[1] === month && parts[2] === day && (year === undefined || parts[0] === year);
}

/** The text without dates and other harmless numbers, and the dates that were in it. */
function readEmail(email: string, receivedYear: number): { text: string; dates: string[] } {
  // An account number goes first, because part of it can look like a phone number.
  let text = [...ACCOUNT_NUMBERS, ...PHONE_NUMBERS].reduce(blank, email);
  text = withoutPoNumber(text);
  const dates: string[] = [];
  text = DATES.reduce((rest, date) => withoutDates(rest, date, receivedYear, dates), text);
  return { text: LINE_NUMBERS.reduce(blank, withoutListMarkers(text)), dates };
}

/** Keeps a number that has a unit or currency after it, as in "as per PO 4800 pcs". */
function blank(text: string, pattern: RegExp): string {
  return text.replace(pattern, (match: string, ...rest: unknown[]) => {
    const offset = rest.find((part) => typeof part === 'number') as number;
    return startsWithMeasure(text.slice(offset + match.length)) ? match : ' # ';
  });
}

/** With two PO numbers in the email, one of them may be a quantity, so none is left out. */
function withoutPoNumber(text: string): string {
  const [poNumber, ...others] = findPoNumbers(text);
  if (poNumber === undefined || others.length > 0) return text;
  const digits = poNumber.slice(3);
  return blank(
    text,
    new RegExp(
      `\\b(?:p\\.\\s?o\\.|p\\s?o|order)[ \\t]*(?:no\\.?|number)?[ \\t]*[-:#]?[ \\t]*${digits}(?![\\d]|[.,/-]\\d)`,
      'g',
    ),
  );
}

function withoutDates(text: string, pattern: RegExp, receivedYear: number, dates: string[]): string {
  return text.replace(pattern, (match: string, year: string | undefined, offset: number) => {
    const rest = text.slice(offset + match.length);
    // In "jan 12 rs" the 12 is a price. In "12 jan carton" the 12 is a day.
    const measured = /\d(?:st|nd|rd|th)?$/.test(match) && startsWithMeasure(rest);
    // "40 may increase" is not a date.
    if (/\bmay\b/.test(match) && year === undefined && /^[ \t]+\p{L}/u.test(rest)) return match;
    if (year === undefined) {
      if (measured) return match;
      dates.push(tidy(match));
      return ' # ';
    }
    // In "10 jan 4800 pcs" the 4800 is not a year.
    const isYear = Math.abs(Number(year) - receivedYear) <= 2 && !measured;
    dates.push(tidy(isYear ? match : match.replace(year, '')));
    return isYear ? ' # ' : ` # ${year}`;
  });
}

const tidy = (date: string) => date.replace(/[\s.,]+$/, '');

/** "1. Carton", "2. Label": only numbers that start their line and count up from 1, at least to 2. */
function withoutListMarkers(text: string): string {
  const marker = /^([ \t]*\(?)(\d{1,2})[.)](?=[ \t]+\S)/;
  const lines = text.split('\n');
  const marked: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (Number(line.match(marker)?.[2]) === marked.length + 1) marked.push(index);
  }
  if (marked.length < 2) return text;
  return lines.map((line, index) => (marked.includes(index) ? line.replace(marker, '$1#') : line)).join('\n');
}
