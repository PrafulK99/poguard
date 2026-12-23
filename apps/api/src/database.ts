import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client.ts';

export type Database = PrismaClient;

export function connect(url: string | undefined): Database {
  if (!url) throw new Error('DATABASE_URL is not set. Add it to .env.');
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/** Our own results are plain data. This drops the readonly types and undefined values. */
export const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

export const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
