import { Inject, Injectable } from '@nestjs/common';
import type { PurchaseOrder } from '@poguard/core';
import type { SafetyResult } from '@poguard/llm';
import { FILTERS, type Filter, type MessageDetail, type MessageList, type MessageSummary, type Review } from '../contract.ts';
import { toIsoDate, type Database } from '../database.ts';
import { DEMO_DATE } from '../demo-date.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { findPurchaseOrder } from '../purchase-orders.ts';
import { liveProblemIn } from '../llm/live-provider.ts';
import { DATABASE } from '../tokens.ts';
import { byUrgency } from './urgency.ts';

const PAGE_SIZE = 100;

/** Reviewed means reviewed by this visitor. "accepted" asks for a saved ACCEPTED decision, so an unfinished message can never be in it. */
const filtersFor = (review: Prisma.HumanReviewWhereInput): Readonly<Record<Filter, Prisma.SupplierMessageWhereInput>> => ({
  needs_you: { reviews: { none: review }, OR: [{ decision: null }, { decision: { status: { not: 'ACCEPTED' } } }] },
  accepted: { reviews: { none: review }, decision: { status: 'ACCEPTED' } },
  done: { reviews: { some: review } },
  // Any order with such a line, even if another line still needs review.
  accepted_by_po_reference: { decision: { lines: { some: { acceptedByPoReference: true } } } },
});

/** Visitor data older than this is never shown, even if the cleanup is late. */
const notExpired = () => ({ gt: new Date(Date.now() - 24 * 60 * 60 * 1_000) });

const reviewedBy = (visitorId: string) => ({ visitorId, createdAt: notExpired() });

/** The shared inbox, plus the visitor's own tries. Never another visitor's. */
const visibleTo = (visitorId: string): Prisma.SupplierMessageWhereInput => ({
  OR: [{ visitorId: null }, { visitorId, createdAt: notExpired() }],
});

const withDecision = (visitorId: string) =>
  ({
    purchaseOrder: { include: { supplier: true } },
    decision: { include: { lines: { orderBy: { lineNo: 'asc' } } } },
    reviews: { where: reviewedBy(visitorId) },
  }) as const satisfies Prisma.SupplierMessageInclude;
type Row = Prisma.SupplierMessageGetPayload<{ include: ReturnType<typeof withDecision> }>;

@Injectable()
export class Inbox {
  readonly #db: Database;

  constructor(@Inject(DATABASE) db: Database) {
    this.#db = db;
  }

  /** The newest 100, with the most urgent first. */
  async list(visitorId: string, filter: Filter | undefined): Promise<MessageList> {
    const visible = visibleTo(visitorId);
    const filters = filtersFor(reviewedBy(visitorId));
    const matching = (name: Filter) => ({ AND: [visible, filters[name]] });
    // One snapshot, so the counts always agree with the list.
    const [rows, total, ...counts] = await this.#db.$transaction(
      [
        this.#db.supplierMessage.findMany({
          where: filter === undefined ? visible : matching(filter),
          orderBy: { seq: 'desc' },
          take: PAGE_SIZE,
          include: withDecision(visitorId),
        }),
        this.#db.supplierMessage.count({ where: visible }),
        ...FILTERS.map((name) => this.#db.supplierMessage.count({ where: matching(name) })),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const messages = await Promise.all(rows.map((row) => this.#summary(row)));
    return {
      demoDate: DEMO_DATE,
      counts: Object.fromEntries(FILTERS.map((name, index) => [name, counts[index]])) as Record<Filter, number>,
      total,
      messages: messages.sort(byUrgency),
    };
  }

  /** Null when it does not exist or belongs to another visitor. The two must look the same. */
  async find(id: string, visitorId: string): Promise<MessageDetail | null> {
    const row = await this.#db.supplierMessage.findFirst({
      where: { AND: [{ id }, visibleTo(visitorId)] },
      include: { ...withDecision(visitorId), extraction: true },
    });
    if (row === null) return null;
    const laterReplies =
      row.visitorId === null
        ? await this.#db.supplierMessage.count({
            where: { purchaseOrderId: row.purchaseOrderId, visitorId: null, seq: { gt: row.seq } },
          })
        : 0;
    const { decision, extraction } = row;
    const review = row.reviews[0];
    return {
      ...(await this.#summary(row)),
      text: row.text,
      hasLaterReply: laterReplies > 0,
      safetyQuotes: extraction ? quotesIn(extraction.safety) : [],
      notes: fromJson(decision?.notes ?? []),
      unmatched: fromJson(decision?.unmatched ?? []),
      liveProblem: extraction ? liveProblemIn([extraction.problem, safetyProblem(extraction.safety)]) : null,
      review: review
        ? {
            kind: review.kind,
            reason: review.reason,
            reply: review.reply,
            outcome: fromJson<Review['outcome']>(review.outcome),
            createdAt: review.createdAt.toISOString(),
          }
        : null,
      log:
        decision && extraction
          ? {
              decidedAt: decision.createdAt.toISOString(),
              latencyMs: decision.latencyMs,
              rulesVersion: decision.rulesVersion,
              llmProvider: extraction.provider,
              extraction: {
                status: extraction.status,
                problem: extraction.problem,
                model: extraction.extractionModel,
                promptVersion: extraction.extractionPrompt,
                result: fromJson(extraction.result),
              },
              safety: {
                model: extraction.safetyModel,
                promptVersion: extraction.safetyPrompt,
                result: extraction.safety,
              },
              llmCalls: extraction.llmCalls,
            }
          : null,
    };
  }

  /** A message with no decision was interrupted. It needs a person, and must never look accepted. */
  async #summary({ decision, ...row }: Row): Promise<MessageSummary> {
    return {
      id: row.id,
      poNumber: row.purchaseOrder.number,
      supplier: row.purchaseOrder.supplier.name,
      receivedAt: toIsoDate(row.receivedAt),
      isOwnTry: row.visitorId !== null,
      status: decision?.status ?? 'NEEDS_REVIEW',
      finished: decision !== null,
      reviewed: row.reviews.length > 0,
      keptOpen: row.reviews.some(({ outcome }) =>
        fromJson<Review['outcome']>(outcome).some(({ actions }) => actions.includes('ESCALATE_BUYER')),
      ),
      safetyActions: decision?.safetyActions ?? [],
      reasons: fromJson(decision?.reasons ?? []),
      lines:
        decision?.lines.map(({ messageId: _messageId, detail, ...line }) =>
          fromJson<MessageSummary['lines'][number]>({ ...line, ...(detail as object) }),
        ) ?? [],
      po: decision ? fromJson<PurchaseOrder>(decision.poSnapshot) : await this.#currentPo(row.purchaseOrder.number),
    };
  }

  /** With no decision there is no snapshot, but the buyer still needs the PO to decide by hand. */
  async #currentPo(number: string): Promise<PurchaseOrder> {
    const stored = await findPurchaseOrder(this.#db, number);
    if (stored === null) throw new Error(`PO ${number} is missing`);
    return stored.order;
  }
}

const quotesIn = (safety: unknown): string[] => {
  const { evidence } = fromJson<Pick<SafetyResult, 'evidence'>>(safety);
  return [...new Set(evidence.flatMap(({ quote, quoteInEmail }) => (quote !== null && quoteInEmail ? [quote] : [])))];
};

const safetyProblem = (safety: unknown): string | null => {
  const { llm } = fromJson<Pick<SafetyResult, 'llm'>>(safety);
  return llm.status === 'ok' ? null : llm.problem;
};

/** Only our own code writes these columns, from the same types. */
const fromJson = <T>(value: unknown) => value as T;
