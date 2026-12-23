import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client.ts';

export type Database = PrismaClient;

export function connect(url: string | undefined): Database {
  if (!url) throw new Error('DATABASE_URL is not set. Add it to .env.');
  // Prisma's driver reads and writes every timestamp as if the session were in UTC. In any other time
  // zone they would shift, and visitor data would be deleted hours too early or too late.
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, options: '-c timezone=UTC' }),
    // The default waits 2 seconds for a connection. The first one after a cold start can take longer,
    // and the first visitor would then see an error.
    transactionOptions: { maxWait: 15_000, timeout: 15_000 },
  });
}

/** Our own results are plain data. This drops the readonly types and undefined values. */
export const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
