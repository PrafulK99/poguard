import { unitName } from '@poguard/core/unit-names';

export { showPrice } from '@poguard/core/show-price';

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const moment = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 10 });

/** For showing only. Every comparison happens in the API, on exact decimals. */
export const showNumber = (value: string) => number.format(Number(value));
export const showDate = (iso: string) => day.format(new Date(iso));
export const showMoment = (iso: string) => moment.format(new Date(iso));
export const showQuantity = (value: string, unit: string) => `${showNumber(value)} ${unitName(unit)}`;

const DAY_MS = 86_400_000;

/** How far a value is from the PO, in words. Empty when it is the same. */
export function describeChange(kind: 'price' | 'quantity' | 'date', ordered: string, confirmed: string): string {
  if (kind === 'date') {
    const days = Math.round((Date.parse(confirmed) - Date.parse(ordered)) / DAY_MS);
    if (days === 0) return '';
    return `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days > 0 ? 'late' : 'early'}`;
  }
  const difference = Number(confirmed) - Number(ordered);
  if (difference === 0) return '';
  const percent = Math.round((Math.abs(difference) / Number(ordered)) * 1000) / 10;
  const direction = kind === 'price' ? ['higher', 'lower'] : ['more', 'less'];
  return `${percent < 0.1 ? 'under 0.1' : percent}% ${difference > 0 ? direction[0] : direction[1]}`;
}
