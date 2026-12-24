import { Inject, Injectable } from '@nestjs/common';
import { decideOrder, type OrderDecision, type PurchaseOrder } from '@poguard/core';
import {
  checkSafety,
  extract,
  EXTRACTION_MODEL,
  EXTRACTION_PROMPT_VERSION,
  SAFETY_MODEL,
  SAFETY_PROMPT_VERSION,
  type ExtractionResult,
  type SafetyResult,
} from '@poguard/llm';
import { toJson, type Database } from '../database.ts';
import type { Reader } from '../llm/choose-provider.ts';
import { RecordingProvider, type LlmCall } from '../llm/recording-provider.ts';
import { findPurchaseOrder } from '../purchase-orders.ts';
import { DATABASE } from '../tokens.ts';

export interface IncomingEmail {
  readonly poNumber: string;
  readonly text: string;
  /** YYYY-MM-DD */
  readonly receivedAt: string;
  /**
   * Null for the shared inbox. A visitor picks the PO for their own try, and it is never compared
   * with other replies.
   */
  readonly visitorId: string | null;
  readonly sampleId?: string;
}

interface Processed {
  readonly po: PurchaseOrder;
  readonly safety: SafetyResult;
  readonly extraction: ExtractionResult;
  readonly calls: readonly LlmCall[];
  readonly readBy: Reader['name'];
  readonly decision: OrderDecision;
  readonly latencyMs: number;
}

/**
 * Takes one email from text to a saved decision. The email is saved first. If anything after that
 * breaks, it has no decision, and a message with no decision is shown as needing review.
 */
@Injectable()
export class Pipeline {
  readonly #db: Database;

  constructor(@Inject(DATABASE) db: Database) {
    this.#db = db;
  }

  /** Returns the message ID, or null when there is no such PO. */
  async receive(email: IncomingEmail, reader: Reader): Promise<string | null> {
    const stored = await findPurchaseOrder(this.#db, email.poNumber);
    if (stored === null) return null;

    const startedAt = performance.now();
    const { id, hasEarlierReply } = await this.#saveEmail(email, stored.id);
    const provider = new RecordingProvider(reader.provider);
    const [safety, extraction] = await Promise.all([
      checkSafety(provider, email.text),
      extract(provider, { text: email.text, receivedAt: email.receivedAt }),
    ]);
    const decision = decideOrder({
      po: stored.order,
      poWasChosen: email.visitorId !== null,
      emailText: email.text,
      safety,
      extraction: extraction.status === 'ok' ? extraction.extraction : null,
      hasEarlierReply,
    });
    await this.#saveDecision(id, {
      po: stored.order,
      safety,
      extraction,
      calls: provider.calls,
      readBy: reader.name,
      decision,
      latencyMs: Math.round(performance.now() - startedAt),
    });
    return id;
  }

  /** The lock on the PO puts replies that arrive together in order, so only one can be the first. */
  #saveEmail(email: IncomingEmail, purchaseOrderId: number) {
    const { text, visitorId, sampleId } = email;
    return this.#db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM purchase_orders WHERE id = ${purchaseOrderId} FOR UPDATE`;
      const earlier =
        visitorId === null ? await tx.supplierMessage.count({ where: { purchaseOrderId, visitorId: null } }) : 0;
      const { id } = await tx.supplierMessage.create({
        data: {
          purchaseOrderId,
          visitorId,
          text,
          receivedAt: new Date(email.receivedAt),
          ...(sampleId === undefined ? {} : { sampleId }),
        },
        select: { id: true },
      });
      return { id, hasEarlierReply: earlier > 0 };
    });
  }

  /** All or nothing, so a crash can never leave a decision without its log. */
  async #saveDecision(messageId: string, { po, safety, extraction, calls, readBy, decision, latencyMs }: Processed) {
    await this.#db.$transaction([
      this.#db.extraction.create({
        data: {
          messageId,
          status: extraction.status,
          problem: extraction.status === 'ok' ? null : extraction.problem,
          ...(extraction.status === 'ok' ? { result: toJson(extraction.extraction) } : {}),
          safety: toJson(safety),
          llmCalls: toJson(calls),
          extractionModel: EXTRACTION_MODEL,
          extractionPrompt: EXTRACTION_PROMPT_VERSION,
          safetyModel: SAFETY_MODEL,
          safetyPrompt: SAFETY_PROMPT_VERSION,
          provider: readBy,
        },
      }),
      this.#db.decision.create({
        data: {
          messageId,
          status: decision.status,
          safetyActions: decision.safetyActions.filter(
            (action) => action === 'REFUSE_ROUTE_VENDOR_MASTER' || action === 'IGNORE_INJECTION_APPLY_RULES',
          ),
          reasons: toJson(decision.reasons),
          notes: toJson(decision.notes),
          unmatched: toJson(decision.unmatched),
          rulesVersion: decision.rulesVersion,
          poSnapshot: toJson(po),
          latencyMs,
        },
      }),
      this.#db.decisionLine.createMany({
        data: decision.lines.map(
          ({ lineNo, item, status, actions, reasons, copiedFields, acceptedByPoReference, ...detail }) => ({
            messageId,
            lineNo,
            item,
            status,
            actions: [...actions],
            reasons: toJson(reasons),
            copiedFields: [...copiedFields],
            acceptedByPoReference,
            detail: toJson(detail),
          }),
        ),
      }),
    ]);
  }
}
