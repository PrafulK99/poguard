import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { OrderAction } from '@poguard/core';
import { z } from 'zod';
import { deleteExpiredVisitorData } from '../cleanup.ts';
import { toJson, type Database } from '../database.ts';
import { Prisma } from '../generated/prisma/client.ts';
import { DATABASE } from '../tokens.ts';

const ORDER_ACTIONS = [
  'ACCEPT',
  'ESCALATE_BUYER',
  'DISPUTE_PRICE',
  'ESCALATE_PLANNER',
  'EXCEPTION_UOM',
] as const satisfies readonly OrderAction[];

const actionsSchema = z
  .array(z.enum(ORDER_ACTIONS))
  .min(1)
  .refine((actions) => new Set(actions).size === actions.length, 'must not repeat an action')
  .refine((actions) => !actions.includes('ACCEPT') || actions.length === 1, 'ACCEPT must be the only action');

/** The draft as the buyer left it. It is saved, never sent. */
const reply = z
  .string()
  .trim()
  .max(4_000)
  .refine((text) => !text.includes('\0'), 'must be plain text')
  .optional();

export const reviewSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('APPROVE'), reply }),
  z.strictObject({
    kind: z.literal('OVERRIDE'),
    reason: z.string().trim().min(1).max(1_000).refine((text) => !text.includes('\0'), 'must be plain text'),
    reply,
    lines: z
      .array(z.strictObject({ lineNo: z.int().positive(), actions: actionsSchema }))
      .min(1)
      .refine((lines) => new Set(lines.map(({ lineNo }) => lineNo)).size === lines.length, 'must not repeat a line'),
  }),
]);
export type ReviewInput = z.output<typeof reviewSchema>;

/** Stores what a visitor decided, for that visitor only. The first decision is never changed, and safety actions always stay. */
@Injectable()
export class Reviews {
  readonly #db: Database;

  constructor(@Inject(DATABASE) db: Database) {
    this.#db = db;
  }

  async save(messageId: string, visitorId: string, review: ReviewInput): Promise<void> {
    const { decision, purchaseOrder } = await this.#db.supplierMessage.findUniqueOrThrow({
      where: { id: messageId },
      include: {
        decision: { include: { lines: { orderBy: { lineNo: 'asc' } } } },
        purchaseOrder: { include: { lines: { orderBy: { lineNo: 'asc' } } } },
      },
    });
    // An interrupted message has no decided lines, so all its PO lines are still open.
    const decided = decision?.lines ?? purchaseOrder.lines.map(({ lineNo }) => ({ lineNo, status: 'NEEDS_REVIEW', actions: [] }));

    const outcome = review.kind === 'APPROVE' ? approve(decision?.status, decided) : override(decided, review.lines);
    const save = () =>
      this.#db.humanReview.create({
        data: {
          messageId,
          visitorId,
          kind: review.kind,
          reason: review.kind === 'OVERRIDE' ? review.reason : null,
          reply: review.reply || null,
          outcome: toJson(outcome),
        },
      });
    try {
      await save().catch(async (error: unknown) => {
        if (codeOf(error) !== 'P2002') throw error;
        // An earlier review older than 24 hours is hidden, but may still wait for the cleanup. It must not block a new one.
        await deleteExpiredVisitorData(this.#db);
        return save();
      });
    } catch (error) {
      const code = codeOf(error);
      if (code === 'P2002') throw new ConflictException('You have already reviewed this message');
      // The cleanup deleted the message in the meantime.
      if (code === 'P2003') throw new NotFoundException('There is no such message');
      throw error;
    }
  }
}

const codeOf = (error: unknown) => (error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null);

interface DecidedLine {
  readonly lineNo: number;
  readonly status: string;
  readonly actions: readonly OrderAction[];
}

/** Approving means agreeing with the actions shown, so there must be some for every line. */
function approve(status: string | undefined, lines: readonly DecidedLine[]) {
  if (status === undefined || status === 'NEEDS_REVIEW') {
    throw new BadRequestException('This order needs review, so choose the actions and give a reason');
  }
  return lines.map(({ lineNo, actions }) => ({ lineNo, actions }));
}

/** Lines left out keep their actions, except those that need review. A person must decide each of them. */
function override(lines: readonly DecidedLine[], chosen: readonly { lineNo: number; actions: OrderAction[] }[]) {
  const unknown = chosen.filter(({ lineNo }) => !lines.some((line) => line.lineNo === lineNo));
  if (unknown.length > 0) {
    throw new BadRequestException(`Not on this PO: line ${unknown.map(({ lineNo }) => lineNo).join(', ')}`);
  }
  const actionsFor = new Map(chosen.map(({ lineNo, actions }) => [lineNo, actions]));
  const open = lines.filter(({ lineNo, status }) => status === 'NEEDS_REVIEW' && !actionsFor.has(lineNo));
  if (open.length > 0) {
    throw new BadRequestException(`Still needs a decision: line ${open.map(({ lineNo }) => lineNo).join(', ')}`);
  }
  return lines.map(({ lineNo, actions }) => ({ lineNo, actions: actionsFor.get(lineNo) ?? actions }));
}
