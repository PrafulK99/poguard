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
import { Limits } from './limits.ts';
import type { Llm } from './llm/choose-provider.ts';
import { Inbox } from './messages/inbox.ts';
import { MessagesController } from './messages/messages.controller.ts';
import { Pipeline } from './messages/pipeline.ts';
import { Reviews } from './messages/reviews.ts';
import { onlyThroughProxy } from './proxy.ts';
import { PurchaseOrdersController } from './purchase-orders.controller.ts';
import type { Settings } from './settings.ts';
import { StatusController } from './status.controller.ts';
import { DATABASE, LLM, SETTINGS } from './tokens.ts';
import { identifyVisitor } from './visitor.ts';

export interface AppOptions {
  readonly db: Database;
  readonly llm: Llm;
  readonly settings: Settings;
}

@Module({})
export class AppModule implements NestModule, OnApplicationShutdown {
  readonly #db: Database;
  readonly #settings: Settings;

  constructor(@Inject(DATABASE) db: Database, @Inject(SETTINGS) settings: Settings) {
    this.#db = db;
    this.#settings = settings;
  }

  static with({ db, llm, settings }: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, StatusController, MessagesController, PurchaseOrdersController, EvalsController],
      providers: [
        { provide: DATABASE, useValue: db },
        { provide: LLM, useValue: llm },
        { provide: SETTINGS, useValue: settings },
        Pipeline,
        Inbox,
        Reviews,
        Limits,
      ],
    };
  }

  configure(consumer: MiddlewareConsumer) {
    // First and on every address, so nothing answers a request that did not come through the website.
    consumer.apply(onlyThroughProxy(this.#settings.proxySecret)).forRoutes('{*path}');
    consumer.apply(identifyVisitor(this.#settings.secureCookie)).forRoutes(MessagesController);
  }

  async onApplicationShutdown() {
    await this.#db.$disconnect();
  }
}
