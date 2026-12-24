import { PrismaPg } from '@prisma/adapter-pg';
import { connectionTo } from './connection.ts';
import { Prisma, PrismaClient } from './generated/prisma/client.ts';

export type Database = PrismaClient;

export function connect(url: string | undefined, certificate?: string): Database {
  // Prisma's driver reads and writes every timestamp as if the session were in UTC. In any other time
  // zone they would shift, and visitor data would be deleted hours too early or too late.
  return new PrismaClient({
    adapter: new PrismaPg({
      ...connectionTo(url, certificate),
      options: '-c timezone=UTC',
      // The free database allows about 15 connections, and during a deploy two versions share them.
      max: 5,
      // Without this, a database that does not answer would keep visitors waiting for ever.
      connectionTimeoutMillis: 15_000,
    }),
    // The default waits 2 seconds for a connection. The first one after a cold start can take longer,
    // and the first visitor would then see an error.
    transactionOptions: { maxWait: 15_000, timeout: 15_000 },
  });
}

/** A hosted connection pooler can ignore the time zone we ask for, so this checks what we really got. */
export async function requireUtc(db: Database): Promise<void> {
  const [row] = await db.$queryRaw<{ zone: string }[]>`SELECT current_setting('TimeZone') AS zone`;
  if (row === undefined || !['UTC', 'Etc/UTC'].includes(row.zone)) {
    throw new Error(`The database session must use UTC, but it uses ${row?.zone}. See docs/LAUNCH.md, "The database must use UTC".`);
  }
}

/** Our own results are plain data. This drops the readonly types and undefined values. */
export const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
