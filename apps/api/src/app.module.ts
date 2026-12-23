import { Inject, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import type { LlmProvider } from '@poguard/llm';
import type { Database } from './database.ts';
import { HealthController } from './health.controller.ts';
import { Inbox } from './messages/inbox.ts';
import { MessagesController } from './messages/messages.controller.ts';
import { Pipeline } from './messages/pipeline.ts';
import { Reviews } from './messages/reviews.ts';
import { DATABASE, LLM_PROVIDER, TODAY, type Today } from './tokens.ts';

/** Indian suppliers, so the day changes at midnight in India. "en-CA" writes YYYY-MM-DD. */
const indianDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

export interface AppOptions {
  readonly db: Database;
  readonly provider: LlmProvider;
  readonly today?: Today;
}

@Module({})
export class AppModule implements OnApplicationShutdown {
  readonly #db: Database;

  constructor(@Inject(DATABASE) db: Database) {
    this.#db = db;
  }

  static with({ db, provider, today = () => indianDate.format(new Date()) }: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, MessagesController],
      providers: [
        { provide: DATABASE, useValue: db },
        { provide: LLM_PROVIDER, useValue: provider },
        { provide: TODAY, useValue: today },
        Pipeline,
        Inbox,
        Reviews,
      ],
    };
  }

  async onApplicationShutdown() {
    await this.#db.$disconnect();
  }
}
