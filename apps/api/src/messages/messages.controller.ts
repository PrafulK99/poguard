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
import { VisitorId } from '../visitor.ts';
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

  constructor(
    @Inject(Pipeline) pipeline: Pipeline,
    @Inject(Inbox) inbox: Inbox,
    @Inject(Reviews) reviews: Reviews,
  ) {
    this.#pipeline = pipeline;
    this.#inbox = inbox;
    this.#reviews = reviews;
  }

  @Get()
  list(
    @Query(new ZodPipe(listSchema)) { filter }: z.output<typeof listSchema>,
    @VisitorId() visitorId: string,
  ) {
    return this.#inbox.list(visitorId, filter);
  }

  @Get(':id')
  find(
    @Param('id', messageId) id: string,
    @VisitorId() visitorId: string,
  ) {
    return this.#findOr404(id, visitorId);
  }

  @Post()
  async submit(
    @Body(new ZodPipe(submissionSchema)) { poNumber, text }: Submission,
    @VisitorId() visitorId: string,
  ) {
    const id = await this.#pipeline.receive({ poNumber, text, visitorId, receivedAt: DEMO_DATE });
    if (id === null) throw new NotFoundException('There is no such PO');
    return this.#findOr404(id, visitorId);
  }

  @Post(':id/review')
  @HttpCode(200)
  async review(
    @Param('id', messageId) id: string,
    @Body(new ZodPipe(reviewSchema)) review: ReviewInput,
    @VisitorId() visitorId: string,
  ) {
    await this.#findOr404(id, visitorId);
    await this.#reviews.save(id, visitorId, review);
    return this.#findOr404(id, visitorId);
  }

  async #findOr404(id: string, visitorId: string) {
    const message = await this.#inbox.find(id, visitorId);
    if (message === null) throw new NotFoundException('There is no such message');
    return message;
  }
}
