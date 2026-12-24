import { connect, requireUtc } from '../database.ts';
import { seed } from './seed.ts';

const db = connect(process.env['DATABASE_URL'], process.env['DATABASE_CA_CERT']);
try {
  await requireUtc(db);
  const { purchaseOrders, emails } = await seed(db);
  console.log(`Seed data is ready: ${purchaseOrders} POs, ${emails} new emails.`);
} finally {
  await db.$disconnect();
}
