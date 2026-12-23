import type { CheckedField, CheckedLine } from '../extraction.ts';
import type {
  LineNote,
  LineReasonCode,
  PurchaseOrderLine,
  ReviewReason,
  SourcedValue,
  ValueField,
} from './types.ts';

export interface ResolvedValues {
  readonly values: Partial<Record<ValueField, SourcedValue>>;
  readonly copiedFields: readonly ValueField[];
  readonly reasons: readonly ReviewReason<LineReasonCode>[];
  readonly notes: readonly LineNote[];
}

const LABELS: Readonly<Record<ValueField, string>> = {
  quantity: 'quantity',
  unit: 'unit',
  unitPrice: 'price',
  deliveryDate: 'delivery date',
  currency: 'currency',
};

/**
 * Joins what the email states with what "as per PO" lets code copy. A stated value always wins.
 * Only a missing field is copied. An unclear one may be a change, so it goes to a human.
 */
export function resolveValues(
  po: PurchaseOrderLine,
  poCurrency: string,
  line: CheckedLine | undefined,
  poReference: { readonly covered: boolean; readonly quote: string | null },
): ResolvedValues {
  const values: Partial<Record<ValueField, SourcedValue>> = {};
  const copiedFields: ValueField[] = [];
  const reasons: ReviewReason<LineReasonCode>[] = [];
  const notes: LineNote[] = [];

  const resolve = (field: ValueField, stated: CheckedField | undefined, ordered: string) => {
    if (stated?.status === 'found') {
      values[field] = { value: stated.value, source: stated.assumed ? 'assumed' : 'email', quote: stated.quote };
    } else if (stated?.status === 'ambiguous') {
      reasons.push({ code: 'FIELD_UNCLEAR', message: `The ${LABELS[field]} is not clear: ${stated.problem}.` });
    } else if (poReference.covered) {
      values[field] = { value: ordered, source: 'po', quote: poReference.quote };
      copiedFields.push(field);
    } else {
      reasons.push({ code: 'FIELD_MISSING', message: `The email does not state the ${LABELS[field]}.` });
    }
  };

  resolve('quantity', line?.qty, po.quantity);
  resolve('unit', line?.uom, po.unit);
  resolve('unitPrice', line?.price, po.unitPrice);
  resolve('deliveryDate', line?.delivery_date, po.needDate);
  if (values.unit?.source === 'assumed') {
    notes.push({ code: 'UNIT_ASSUMED', message: `No unit was stated, so ${values.unit.value} was assumed.` });
  }

  if (line === undefined || line.currency.status === 'missing') {
    if (values.unitPrice?.source === 'po') {
      values.currency = { value: poCurrency, source: 'po', quote: poReference.quote };
      copiedFields.push('currency');
    } else {
      values.currency = { value: poCurrency, source: 'assumed', quote: null };
      notes.push({ code: 'CURRENCY_ASSUMED', message: `No currency was named, so the PO currency ${poCurrency} was assumed.` });
    }
  } else {
    resolve('currency', line.currency, poCurrency);
  }
  return { values, copiedFields, reasons, notes };
}
