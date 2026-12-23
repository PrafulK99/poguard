import { Controller, Get } from '@nestjs/common';
import type { Evals } from '../contract.ts';
import { readEvals } from './read-evals.ts';

@Controller('evals')
export class EvalsController {
  /** Read once at the start, so a missing or damaged file stops the start instead of breaking the page. */
  readonly #evals: Evals = readEvals();

  @Get()
  find(): Evals {
    return this.#evals;
  }
}
