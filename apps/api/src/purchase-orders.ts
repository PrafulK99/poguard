import type { PurchaseOrder } from '@poguard/core';
import { toIsoDate, type Database } from './database.ts';

export interface StoredPurchaseOrder {
  readonly id: number;
  readonly order: PurchaseOrder;
}

/** Reads the PO once, so one decision never mixes old and new values. */
export async function findPurchaseOrder(db: Database, number: string): Promise<StoredPurchaseOrder | null> {
  const row = await db.purchaseOrder.findUnique({
    where: { number },
    include: { supplier: true, lines: { orderBy: { lineNo: 'asc' }, include: { planning: true } } },
  });
  if (row === null) return null;
  return {
    id: row.id,
    order: {
      number: row.number,
      currency: row.currency,
      lines: row.lines.map((line) => ({
        lineNo: line.lineNo,
        item: line.item,
        aliases: line.aliases,
        quantity: line.quantity.toFixed(),
        unit: line.unit,
        packSize: line.packSize.toFixed(),
        unitPrice: line.unitPrice.toFixed(),
        critical: line.critical,
        supplierPriceHold: row.supplier.priceHold,
        needDate: toIsoDate(line.needDate),
        planning: line.planning && {
          onHand: line.planning.onHand.toFixed(),
          dailyUsage: line.planning.dailyUsage.toFixed(),
          safetyStock: line.planning.safetyStock.toFixed(),
          stockAsOf: toIsoDate(line.planning.stockAsOf),
        },
      })),
    },
  };
}
