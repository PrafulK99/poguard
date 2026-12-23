import type { MessageSummary } from '@poguard/api/contract';
import type { CheckedLine, LineDecision } from '@poguard/core';
import { unitName } from '@poguard/core/unit-names';
import { describeChange, showDate, showNumber, showPrice, showQuantity } from '../format.ts';

type PoLine = MessageSummary['po']['lines'][number];

export interface Shown {
  readonly text: string;
  /** The words in the email it came from. Empty when there are none. */
  readonly quotes: readonly string[];
  /** Copied from the PO or assumed by code, so the supplier did not state it. */
  readonly origin: 'From PO' | 'Assumed' | null;
  /** How it differs from the PO, such as "8% higher". */
  readonly change: string;
}

export interface ValueRow {
  readonly label: string;
  readonly ordered: string;
  /** More than one for a split delivery. */
  readonly confirmed: readonly Shown[];
  /** A rule or a review reason is about this value. */
  readonly problem: 'red' | 'amber' | null;
}

const NOT_STATED: Shown = { text: 'Not stated', quotes: [], origin: null, change: '' };
const compact = (quotes: readonly (string | null | undefined)[]) => [...new Set(quotes.filter((quote) => quote != null && quote !== ''))] as string[];
const originOf = (source: 'email' | 'po' | 'assumed') => (source === 'po' ? 'From PO' : source === 'assumed' ? 'Assumed' : null);

/** One row for each value, with what the supplier wrote even when it could not be used. */
export function valueRows(line: LineDecision, ordered: PoLine, currency: string): ValueRow[] {
  const { quantity, unit, unitPrice, deliveryDate, currency: confirmedCurrency } = line.values;
  const has = (...codes: string[]) =>
    line.findings.some(({ ruleId }) => codes.includes(ruleId)) || line.reasons.some(({ code }) => codes.includes(code));
  const unusable = (shown: readonly Shown[]) => shown.some(({ text }) => text.startsWith('Not ') || text.includes('not clear'));
  const row = (label: string, orderedText: string, confirmed: readonly Shown[], isProblem: boolean, isDispute = false): ValueRow => ({
    label,
    ordered: orderedText,
    confirmed,
    problem: isDispute ? 'red' : isProblem || unusable(confirmed) ? 'amber' : null,
  });
  /** With no decided value, shows each thing the email said about it. */
  const fromEmail = (read: (stated: CheckedLine) => Shown): Shown[] => (line.stated.length > 0 ? line.stated.map(read) : [NOT_STATED]);

  const quantities: Shown[] =
    quantity
      ? [
          {
            text: unit ? showQuantity(quantity.value, unit.value) : `${showNumber(quantity.value)}, unit not clear`,
            quotes: compact([quantity.quote, unit?.quote, unit ? null : line.stated[0]?.uom.quote]),
            origin: originOf(quantity.source),
            change: unit?.value === ordered.unit ? describeChange('quantity', ordered.quantity, quantity.value) : '',
          },
        ]
      : fromEmail(({ qty, uom }) => ({
          ...NOT_STATED,
          text:
            qty.value === null ? unread(qty.status) : `${showNumber(qty.value)} ${uom.value === null ? '(unit not clear)' : unitName(uom.value)}`,
          quotes: compact([qty.quote, uom.quote]),
        }));

  const prices: Shown[] =
    unitPrice
      ? [
          {
            text: showPrice(unitPrice.value, confirmedCurrency?.value ?? ''),
            quotes: compact([unitPrice.quote, unitPrice.source === 'email' && confirmedCurrency?.source === 'email' ? confirmedCurrency.quote : null]),
            origin: originOf(unitPrice.source),
            change:
              confirmedCurrency?.value === currency && unit?.value === ordered.unit
                ? describeChange('price', ordered.unitPrice, unitPrice.value)
                : '',
          },
        ]
      : fromEmail(({ price, currency: stated }) => ({
          ...NOT_STATED,
          text: price.value === null ? unread(price.status) : showPrice(price.value, stated.value ?? currency),
          quotes: compact([price.quote, stated.quote]),
        }));

  const dates: Shown[] =
    deliveryDate
      ? [
          {
            text: showDate(deliveryDate.value),
            quotes: compact([deliveryDate.quote]),
            origin: originOf(deliveryDate.source),
            change: describeChange('date', ordered.needDate, deliveryDate.value),
          },
        ]
      : fromEmail(({ delivery_date: date }) => ({
          ...NOT_STATED,
          text: date.value === null ? unread(date.status) : showDate(date.value),
          quotes: compact([date.quote]),
        }));

  return [
    ...(line.substitute === null
      ? []
      : [
          row(
            'Item',
            ordered.item,
            [{ ...NOT_STATED, text: line.substitute, quotes: compact([line.stated[0]?.substitution.quote, line.stated[0]?.item.quote]) }],
            true,
          ),
        ]),
    row(
      'Quantity',
      showQuantity(ordered.quantity, ordered.unit),
      quantities,
      has('R3_QUANTITY_TOLERANCE', 'R4_UNIT_OF_MEASURE', 'QUANTITY_UNDER_HALF', 'SPLIT_DELIVERY'),
    ),
    row(
      'Unit price',
      showPrice(ordered.unitPrice, currency),
      prices,
      has('R1_PRICE_TOLERANCE', 'CURRENCY_DIFFERS'),
      has('R2_PRICE_HOLD'),
    ),
    row('Delivery', showDate(ordered.needDate), dates, has('R5_LATE_DATE', 'DELIVERY_BEFORE_STOCK_DATE', 'SPLIT_DELIVERY')),
  ];
}

const unread = (status: string) => (status === 'ambiguous' ? 'Not clear' : 'Not stated');
