import { connect } from '../database.ts';
import { seed } from './seed.ts';

const db = connect(process.env['DATABASE_URL']);
try {
  const { purchaseOrders, emails } = await seed(db);
  console.log(`Seed data is ready: ${purchaseOrders} POs, ${emails} new emails.`);
} finally {
  await db.$disconnect();
}
