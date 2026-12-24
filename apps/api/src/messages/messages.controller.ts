import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { FILTERS } from '../contract.ts';
import { DEMO_DATE } from '../demo-date.ts';
import { Limits } from '../limits.ts';
import { DAILY_CAP_READER, type Llm, type Reader } from '../llm/choose-provider.ts';
import { LLM } from '../tokens.ts';
import { CurrentVisitor, type Visitor } from '../visitor.ts';
import { ZodPipe } from '../zod-pipe.ts';
import { Inbox } from './inbox.ts';
import { Pipeline } from './pipeline.ts';
import { reviewSchema, Reviews, type ReviewInput } from './reviews.ts';

const MAX_TEXT = 4_000;

const submissionSchema = z.strictObject({
  poNumber: z.string().min(1).max(50),
  // Postgres cannot store a NUL character.
  text: z.string().max(MAX_TEXT).regex(/\S/, 'must not be empty').refine((text) => !text.includes('\0'), 'must be plain text'),
});
type Submission = z.output<typeof submissionSchema>;

const listSchema = z.strictObject({ filter: z.enum(FILTERS).optional() });
const messageId = new ZodPipe(z.uuid());

@Controller('messages')
export class MessagesController {
  readonly #pipeline: Pipeline;
  readonly #inbox: Inbox;
  readonly #reviews: Reviews;
  readonly #limits: Limits;
  readonly #llm: Llm;

  constructor(
    @Inject(Pipeline) pipeline: Pipeline,
    @Inject(Inbox) inbox: Inbox,
    @Inject(Reviews) reviews: Reviews,
    @Inject(Limits) limits: Limits,
    @Inject(LLM) llm: Llm,
  ) {
    this.#pipeline = pipeline;
    this.#inbox = inbox;
    this.#reviews = reviews;
    this.#limits = limits;
    this.#llm = llm;
  }

  @Get()
  list(
    @Query(new ZodPipe(listSchema)) { filter }: z.output<typeof listSchema>,
    @CurrentVisitor() visitor: Visitor,
  ) {
    return this.#inbox.list(visitor.id, filter);
  }

  @Get(':id')
  find(
    @Param('id', messageId) id: string,
    @CurrentVisitor() visitor: Visitor,
  ) {
    return this.#findOr404(id, visitor.id);
  }

  @Post()
  async submit(
    @Body(new ZodPipe(submissionSchema)) { poNumber, text }: Submission,
    @CurrentVisitor() visitor: Visitor,
  ) {
    await this.#limits.countSave(visitor);
    const reader = await this.#readerFor(text, visitor);
    const id = await this.#pipeline.receive({ poNumber, text, visitorId: visitor.id, receivedAt: DEMO_DATE }, reader);
    if (id === null) throw new NotFoundException('There is no such PO');
    return this.#findOr404(id, visitor.id);
  }

  @Post(':id/review')
  @HttpCode(200)
  async review(
    @Param('id', messageId) id: string,
    @Body(new ZodPipe(reviewSchema)) review: ReviewInput,
    @CurrentVisitor() visitor: Visitor,
  ) {
    await this.#findOr404(id, visitor.id);
    await this.#limits.countSave(visitor);
    await this.#reviews.save(id, visitor.id, review);
    return this.#findOr404(id, visitor.id);
  }

  /** Only text that has no stored reply uses a live try. */
  async #readerFor(text: string, visitor: Visitor): Promise<Reader> {
    const { stored, hasStoredReply, live } = this.#llm;
    if (live === null || hasStoredReply(text)) return stored;
    return (await this.#limits.takeLiveTry(visitor)) ? live() : DAILY_CAP_READER;
  }

  async #findOr404(id: string, visitorId: string) {
    const message = await this.#inbox.find(id, visitorId);
    if (message === null) throw new NotFoundException('There is no such message');
    return message;
  }
}
