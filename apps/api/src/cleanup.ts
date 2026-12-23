import type { Database } from './database.ts';

/**
 * Deletes visitor emails older than 24 hours, with everything decided about them, and visitor reviews
 * of the shared samples older than 24 hours. The database refuses to delete anything else.
 */
export async function deleteExpiredVisitorData(db: Database): Promise<{ messages: number; reviews: number }> {
  const [deleted] = await db.$queryRaw<{ messages: number; reviews: number }[]>`
    SELECT messages, reviews FROM delete_expired_visitor_data()`;
  if (deleted === undefined) throw new Error('The cleanup returned nothing');
  return deleted;
}
