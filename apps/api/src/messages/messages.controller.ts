import {
  Body,
  Controller,
  createParamDecorator,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  type ExecutionContext,
} from '@nestjs/common';
import { z } from 'zod';
import { TODAY, type Today } from '../tokens.ts';
import { ZodPipe } from '../zod-pipe.ts';
import { FILTERS, Inbox } from './inbox.ts';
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

/** A random ID that the visitor's browser makes. Whoever knows it can see that visitor's tries. */
const VisitorId = createParamDecorator((_data: unknown, context: ExecutionContext): unknown =>
  context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>().headers['x-visitor-id'],
);
const anyVisitor = new ZodPipe(z.uuid({ error: 'x-visitor-id must be a UUID' }).optional());
const namedVisitor = new ZodPipe(z.uuid({ error: 'x-visitor-id must be a UUID' }));

@Controller('messages')
export class MessagesController {
  readonly #pipeline: Pipeline;
  readonly #inbox: Inbox;
  readonly #reviews: Reviews;
  readonly #today: Today;

  constructor(
    @Inject(Pipeline) pipeline: Pipeline,
    @Inject(Inbox) inbox: Inbox,
    @Inject(Reviews) reviews: Reviews,
    @Inject(TODAY) today: Today,
  ) {
    this.#pipeline = pipeline;
    this.#inbox = inbox;
    this.#reviews = reviews;
    this.#today = today;
  }

  @Get()
  list(
    @Query(new ZodPipe(listSchema)) { filter }: z.output<typeof listSchema>,
    @VisitorId(anyVisitor) visitorId: string | undefined,
  ) {
    return this.#inbox.list(visitorId ?? null, filter);
  }

  @Get(':id')
  find(
    @Param('id', messageId) id: string,
    @VisitorId(anyVisitor) visitorId: string | undefined,
  ) {
    return this.#findOr404(id, visitorId);
  }

  /** The header is required, so a visitor's email can never land in the shared inbox. */
  @Post()
  async submit(
    @Body(new ZodPipe(submissionSchema)) { poNumber, text }: Submission,
    @VisitorId(namedVisitor) visitorId: string,
  ) {
    const id = await this.#pipeline.receive({ poNumber, text, visitorId, receivedAt: this.#today() });
    if (id === null) throw new NotFoundException('There is no such PO');
    return this.#findOr404(id, visitorId);
  }

  @Post(':id/review')
  @HttpCode(200)
  async review(
    @Param('id', messageId) id: string,
    @Body(new ZodPipe(reviewSchema)) review: ReviewInput,
    @VisitorId(anyVisitor) visitorId: string | undefined,
  ) {
    await this.#findOr404(id, visitorId);
    await this.#reviews.save(id, review);
    return this.#findOr404(id, visitorId);
  }

  async #findOr404(id: string, visitorId: string | undefined) {
    const message = await this.#inbox.find(id, visitorId ?? null);
    if (message === null) throw new NotFoundException('There is no such message');
    return message;
  }
}
