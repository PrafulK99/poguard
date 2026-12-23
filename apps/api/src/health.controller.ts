import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { Database } from './database.ts';
import { DATABASE } from './tokens.ts';

@Controller('health')
export class HealthController {
  readonly #db: Database;

  constructor(@Inject(DATABASE) db: Database) {
    this.#db = db;
  }

  @Get()
  async check() {
    try {
      await this.#db.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'database unavailable' });
    }
    return { status: 'ok' };
  }
}
