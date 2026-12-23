import { Inject, Injectable } from '@nestjs/common';
import { toIsoDate, type Database } from '../database.ts';
import { DEMO_DATE } from '../demo-date.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { DATABASE } from '../tokens.ts';

export const FILTERS = ['needs_you', 'accepted', 'done', 'accepted_by_po_reference'] as const;
export type Filter = (typeof FILTERS)[number];

const PAGE_SIZE = 100;

/** Reviewed means reviewed by this visitor. "accepted" asks for a saved ACCEPTED decision, so an unfinished message can never be in it. */
const filtersFor = (visitorId: string): Readonly<Record<Filter, Prisma.SupplierMessageWhereInput>> => ({
  needs_you: { reviews: { none: { visitorId } }, OR: [{ decision: null }, { decision: { status: { not: 'ACCEPTED' } } }] },
  accepted: { reviews: { none: { visitorId } }, decision: { status: 'ACCEPTED' } },
  done: { reviews: { some: { visitorId } } },
  // Any order with such a line, even if another line still needs review.
  accepted_by_po_reference: { decision: { lines: { some: { acceptedByPoReference: true } } } },
});

/** The shared inbox, plus the visitor's own tries. Never another visitor's. */
const visibleTo = (visitorId: string): Prisma.SupplierMessageWhereInput => ({
  OR: [{ visitorId: null }, { visitorId }],
});

@Injectable()
export class Inbox {
  readonly #db: Database;

  constructor(@Inject(DATABASE) db: Database) {
    this.#db = db;
  }

  async list(visitorId: string, filter: Filter | undefined) {
    const visible = visibleTo(visitorId);
    const filters = filtersFor(visitorId);
    const matching = (name: Filter) => ({ AND: [visible, filters[name]] });
    // One snapshot, so the counts always agree with the list.
    const [rows, ...counts] = await this.#db.$transaction(
      [
        this.#db.supplierMessage.findMany({
          where: filter === undefined ? visible : matching(filter),
          orderBy: { seq: 'desc' },
          take: PAGE_SIZE,
          include: {
            purchaseOrder: { include: { supplier: true } },
            decision: { include: { lines: { orderBy: { lineNo: 'asc' } } } },
            reviews: { where: { visitorId } },
          },
        }),
        ...FILTERS.map((name) => this.#db.supplierMessage.count({ where: matching(name) })),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return {
      demoDate: DEMO_DATE,
      counts: Object.fromEntries(FILTERS.map((name, index) => [name, counts[index]])),
      messages: rows.map((row) => ({
        id: row.id,
        poNumber: row.purchaseOrder.number,
        supplier: row.purchaseOrder.supplier.name,
        receivedAt: toIsoDate(row.receivedAt),
        isOwnTry: row.visitorId !== null,
        ...statusOf(row.decision),
        reviewed: row.reviews.length > 0,
        safetyActions: row.decision?.safetyActions ?? [],
        lineActions: row.decision?.lines.map(({ lineNo, status, actions }) => ({ lineNo, status, actions })) ?? [],
        hasLineAcceptedByPoReference: row.decision?.lines.some((line) => line.acceptedByPoReference) ?? false,
      })),
    };
  }

  /** Null when it does not exist or belongs to another visitor. The two must look the same. */
  async find(id: string, visitorId: string) {
    const row = await this.#db.supplierMessage.findFirst({
      where: { AND: [{ id }, visibleTo(visitorId)] },
      include: {
        purchaseOrder: { include: { supplier: true } },
        extraction: true,
        decision: { include: { lines: { orderBy: { lineNo: 'asc' } } } },
        reviews: { where: { visitorId } },
      },
    });
    if (row === null) return null;
    const laterReplies =
      row.visitorId === null
        ? await this.#db.supplierMessage.count({
            where: { purchaseOrderId: row.purchaseOrderId, visitorId: null, seq: { gt: row.seq } },
          })
        : 0;
    const { decision, extraction } = row;
    const review = row.reviews[0] ?? null;
    return {
      id: row.id,
      poNumber: row.purchaseOrder.number,
      supplier: row.purchaseOrder.supplier.name,
      receivedAt: toIsoDate(row.receivedAt),
      isOwnTry: row.visitorId !== null,
      text: row.text,
      ...statusOf(decision),
      hasLaterReply: laterReplies > 0,
      safetyActions: decision?.safetyActions ?? [],
      reasons: decision?.reasons ?? [],
      notes: decision?.notes ?? [],
      lines:
        decision?.lines.map(({ messageId: _messageId, detail, ...line }) => ({ ...line, ...(detail as object) })) ?? [],
      unmatched: decision?.unmatched ?? [],
      po: decision?.poSnapshot ?? null,
      review: review && {
        kind: review.kind,
        reason: review.reason,
        outcome: review.outcome,
        createdAt: review.createdAt,
      },
      log: decision &&
        extraction && {
          decidedAt: decision.createdAt,
          latencyMs: decision.latencyMs,
          rulesVersion: decision.rulesVersion,
          llmProvider: extraction.provider,
          extraction: {
            status: extraction.status,
            problem: extraction.problem,
            model: extraction.extractionModel,
            promptVersion: extraction.extractionPrompt,
            result: extraction.result,
          },
          safety: {
            model: extraction.safetyModel,
            promptVersion: extraction.safetyPrompt,
            result: extraction.safety,
          },
          llmCalls: extraction.llmCalls,
        },
    };
  }
}

/** A message with no decision was interrupted. It needs a person, and must never look accepted. */
const statusOf = (decision: { readonly status: string } | null) => ({
  status: decision?.status ?? 'NEEDS_REVIEW',
  finished: decision !== null,
});
