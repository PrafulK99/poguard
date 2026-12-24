import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { SiteStatus } from './contract.ts';
import type { Database } from './database.ts';
import type { Llm } from './llm/choose-provider.ts';
import type { ApiRequest } from './proxy.ts';
import { DATABASE, LLM } from './tokens.ts';

/** What the daily check and "pnpm check:site" need to know. It holds nothing about other visitors. */
@Controller('status')
export class StatusController {
  readonly #db: Database;
  readonly #llm: Llm;

  constructor(@Inject(DATABASE) db: Database, @Inject(LLM) llm: Llm) {
    this.#db = db;
    this.#llm = llm;
  }

  @Get()
  async status(@Req() { visitorIp = null }: ApiRequest): Promise<SiteStatus> {
    // The cleanup runs every hour, so two extra hours mean that it has stopped.
    const [row] = await this.#db.$queryRaw<{ late: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM supplier_messages WHERE visitor_id IS NOT NULL AND created_at < now() - interval '26 hours')
          OR EXISTS (SELECT 1 FROM human_reviews WHERE created_at < now() - interval '26 hours')
          OR EXISTS (SELECT 1 FROM usage_counts WHERE created_at < now() - interval '26 hours') AS late`;
    return { cleanup: row?.late === false ? 'ok' : 'late', liveLlm: this.#llm.live !== null, yourAddress: visitorIp };
  }
}
