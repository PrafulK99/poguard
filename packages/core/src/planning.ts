import { z } from 'zod';
import { Dec } from './decimal.ts';
import type { Delivery } from './schemas.ts';

const isoDate = z.iso.date();

/** Late means after the need date (docs/DECISIONS.md Q10, Q11). Dates are YYYY-MM-DD. */
export function classifyDelivery(needDate: string, deliveryDate: string): Delivery {
  const need = isoDate.parse(needDate);
  const delivery = isoDate.parse(deliveryDate);
  // Valid YYYY-MM-DD strings sort in date order, so no clock or time zone is involved.
  if (delivery > need) return 'late';
  return delivery < need ? 'early' : 'on_time';
}

/**
 * Cover exactly at safety stock does not count as above it (docs/DECISIONS.md Q11).
 * How projected cover is calculated is still open (D5), so the caller supplies it.
 */
export function staysAboveSafetyStock(projectedCover: string, safetyStock: string): boolean {
  return new Dec(projectedCover).gt(new Dec(safetyStock));
}
