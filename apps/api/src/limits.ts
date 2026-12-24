import { createHmac } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Database } from './database.ts';
import type { Prisma } from './generated/prisma/client.ts';
import { networkOf } from './proxy.ts';
import type { Settings } from './settings.ts';
import { DATABASE, SETTINGS } from './tokens.ts';
import type { Visitor } from './visitor.ts';

/** People in one office share an address, so an address is allowed three times as much as one visitor. */
export const LIMITS = {
  /** Live LLM tries in 24 hours. Groq's free plan allows 100 requests a day for each model, and a try can need two. */
  live: { visitor: 5, address: 15, everyone: 40 },
  /** Submissions and reviews in one hour, so nobody can fill the database. The examples count too. */
  save: { visitor: 60, address: 180 },
} as const;

type Kind = keyof typeof LIMITS;
interface Used {
  readonly visitor: number;
  readonly address: number;
  readonly everyone: number;
}

/**
 * Kept in the database, because the free API host restarts often and forgets its memory. If the count
 * cannot be read or saved, this throws, so no limit is ever skipped.
 */
@Injectable()
export class Limits {
  readonly #db: Database;
  readonly #ipHashKey: string;

  constructor(@Inject(DATABASE) db: Database, @Inject(SETTINGS) { ipHashKey }: Settings) {
    this.#db = db;
    this.#ipHashKey = ipHashKey;
  }

  /** Counts one submission or review. */
  countSave(visitor: Visitor): Promise<void> {
    return this.#count('save', visitor, 1, (used) => {
      if (used.visitor >= LIMITS.save.visitor || used.address >= LIMITS.save.address) {
        throw tooMany('That is a lot of requests in one hour. Try again later.');
      }
      return true;
    }).then(() => undefined);
  }

  /** Takes one live try. False when everyone together has used up the demo's daily cap. */
  takeLiveTry(visitor: Visitor): Promise<boolean> {
    return this.#count('live', visitor, 24, (used) => {
      if (used.visitor >= LIMITS.live.visitor) {
        throw tooMany(`You have used your ${LIMITS.live.visitor} live tries for 24 hours. The examples still work.`);
      }
      if (used.address >= LIMITS.live.address) {
        throw tooMany(`Your network has used its ${LIMITS.live.address} live tries for 24 hours. The examples still work.`);
      }
      return used.everyone < LIMITS.live.everyone;
    });
  }

  /** The lock makes requests that arrive together wait for each other, so they cannot pass a limit side by side. */
  #count(kind: Kind, visitor: Visitor, hours: number, isAllowed: (used: Used) => boolean): Promise<boolean> {
    const ipHash = this.#hash(visitor.ip);
    return this.#db.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`poguard.${kind}`}))`;
      const [used] = await tx.$queryRaw<Used[]>`
        SELECT count(*) FILTER (WHERE visitor_id = ${visitor.id}::uuid)::int AS visitor,
               count(*) FILTER (WHERE ip_hash = ${ipHash})::int AS address,
               count(*)::int AS everyone
        FROM usage_counts
        WHERE kind = ${kind} AND created_at > statement_timestamp() - make_interval(hours => ${hours}::int)`;
      if (used === undefined) throw new Error('The limits could not be read');
      if (!isAllowed(used)) return false;
      await tx.usageCount.create({ data: { kind, visitorId: visitor.id, ipHash } });
      return true;
    });
  }

  /** Visitors whose address is unknown share one limit, so hiding it never gives more tries. */
  #hash(ip: string | null): string {
    return createHmac('sha256', this.#ipHashKey).update(ip === null ? 'unknown' : networkOf(ip)).digest('hex');
  }
}

const tooMany = (message: string) => new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
