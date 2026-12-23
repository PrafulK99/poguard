import { z } from 'zod';

const isoDate = z.iso.date();

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const YEAR = '(?:,?\\s+(\\d{4}))?';
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]*(?:of\\s+)?${MONTH}\\b\\.?${YEAR}`, 'gi');
const MONTH_DAY = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b${YEAR}`, 'gi');
const NUMERIC = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g;
const ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

export interface WrittenDate {
  readonly day: number;
  readonly month: number;
  readonly year?: number | undefined;
}

export function writtenDates(text: string): WrittenDate[] {
  const month = (name: string | undefined) =>
    MONTHS.indexOf((name ?? '').slice(0, 3).toLowerCase()) + 1;
  const year = (digits: string | undefined) => (digits ? Number(digits) : undefined);
  return [
    ...[...text.matchAll(DAY_MONTH)].map((m) => ({ day: Number(m[1]), month: month(m[2]), year: year(m[3]) })),
    ...[...text.matchAll(MONTH_DAY)].map((m) => ({ day: Number(m[2]), month: month(m[1]), year: year(m[3]) })),
    ...[...text.matchAll(ISO)].map((m) => ({ day: Number(m[3]), month: Number(m[2]), year: Number(m[1]) })),
    // 13/01/2027 can only be 13 January. 10/01/2027 could be two dates, so it is left out.
    ...[...text.matchAll(NUMERIC)].flatMap((m) => {
      const [first, second] = [Number(m[1]), Number(m[2])];
      if (first > 12 && second <= 12) return [{ day: first, month: second, year: year(m[3]) }];
      if (second > 12 && first <= 12) return [{ day: second, month: first, year: year(m[3]) }];
      return first === second && first <= 12 ? [{ day: first, month: second, year: year(m[3]) }] : [];
    }),
  ];
}

/** Blanks out dates, so that what is left can be searched for other numbers. */
export function withoutDates(text: string): string {
  return [ISO, NUMERIC, DAY_MONTH, MONTH_DAY].reduce((rest, date) => rest.replace(date, ' '), text);
}

/**
 * Checks the LLM's date against the day and month written in the quote, and works out
 * the year in code: the stated year, or else the first such date on or after the day
 * the email arrived. Returns null when the quote does not contain the date.
 */
export function resolveDate(claimed: string, quote: string, receivedAt: string): string | null {
  if (!isoDate.safeParse(claimed).success) return null;
  const [, month, day] = claimed.split('-').map(Number);
  const matches = writtenDates(quote).filter((date) => date.day === day && date.month === month);
  const years = new Set(matches.map((date) => date.year));
  if (years.size !== 1) return null;

  const monthDay = claimed.slice(5);
  const stated = [...years][0];
  if (stated !== undefined) return validDate(`${stated}-${monthDay}`);

  const received = isoDate.parse(receivedAt);
  const thisYear = Number(received.slice(0, 4));
  const first = `${thisYear}-${monthDay}`;
  return validDate(first >= received ? first : `${thisYear + 1}-${monthDay}`);
}

const validDate = (date: string): string | null => (isoDate.safeParse(date).success ? date : null);
