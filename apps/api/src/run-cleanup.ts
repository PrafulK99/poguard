import { deleteExpiredVisitorData } from './cleanup.ts';
import { connect } from './database.ts';

const db = connect(process.env['DATABASE_URL']);
try {
  const { messages, reviews } = await deleteExpiredVisitorData(db);
  console.log(`Deleted ${messages} visitor emails and ${reviews} visitor reviews.`);
} finally {
  await db.$disconnect();
}
