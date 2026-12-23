import {
  Inject,
  Module,
  type DynamicModule,
  type MiddlewareConsumer,
  type NestModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Database } from './database.ts';
import { EvalsController } from './evals/evals.controller.ts';
import { HealthController } from './health.controller.ts';
import type { Llm } from './llm/choose-provider.ts';
import { Inbox } from './messages/inbox.ts';
import { MessagesController } from './messages/messages.controller.ts';
import { Pipeline } from './messages/pipeline.ts';
import { Reviews } from './messages/reviews.ts';
import { PurchaseOrdersController } from './purchase-orders.controller.ts';
import { DATABASE, LLM, SECURE_COOKIE } from './tokens.ts';
import { identifyVisitor } from './visitor.ts';

export interface AppOptions {
  readonly db: Database;
  readonly llm: Llm;
  /** True wherever the site is served over HTTPS. */
  readonly secureCookie: boolean;
}

@Module({})
export class AppModule implements NestModule, OnApplicationShutdown {
  readonly #db: Database;
  readonly #secureCookie: boolean;

  constructor(@Inject(DATABASE) db: Database, @Inject(SECURE_COOKIE) secureCookie: boolean) {
    this.#db = db;
    this.#secureCookie = secureCookie;
  }

  static with({ db, llm, secureCookie }: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, MessagesController, PurchaseOrdersController, EvalsController],
      providers: [
        { provide: DATABASE, useValue: db },
        { provide: LLM, useValue: llm },
        { provide: SECURE_COOKIE, useValue: secureCookie },
        Pipeline,
        Inbox,
        Reviews,
      ],
    };
  }

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(identifyVisitor(this.#secureCookie)).forRoutes(MessagesController);
  }

  async onApplicationShutdown() {
    await this.#db.$disconnect();
  }
}
