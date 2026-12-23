import { z } from 'zod';
import { Dec } from '../decimal.ts';
import { staysAboveSafetyStock } from '../planning.ts';
import type { StockPlan } from './types.ts';

const DAY_MS = 86_400_000;
const isoDate = z.iso.date();
const amount = z.string().regex(/^\d{1,15}(\.\d{1,10})?$/);
const stockPlanSchema = z.object({ onHand: amount, dailyUsage: amount, safetyStock: amount, stockAsOf: isoDate });

/** Calendar days between two YYYY-MM-DD dates. Both are read as UTC, so no time zone can shift them. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export type StockCover = 'above_safety_stock' | 'not_above' | 'before_stock_date' | 'invalid';

/** On-hand stock less daily usage until the delivery (docs/DECISIONS.md D5, D8, D13). */
export function stockCoverAt(delivery: string, plan: StockPlan): StockCover {
  if (!stockPlanSchema.safeParse(plan).success || !isoDate.safeParse(delivery).success) return 'invalid';
  const days = daysBetween(plan.stockAsOf, delivery);
  if (days < 0) return 'before_stock_date';
  const cover = new Dec(plan.onHand).minus(new Dec(plan.dailyUsage).times(days));
  return staysAboveSafetyStock(cover.toFixed(), plan.safetyStock) ? 'above_safety_stock' : 'not_above';
}
