import { defineConfig } from 'prisma/config';
import { migrationUrl } from './src/connection.ts';

const url = process.env['DATABASE_URL'];

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // "prisma generate" runs without a database.
  datasource: { url: url ? migrationUrl(url, process.env['DATABASE_CA_CERT']) : '' },
});
