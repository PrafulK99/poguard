// Empties the test database, fills it with the sample data, and starts the built API on it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = new URL('../../../', import.meta.url);
const envFile = new URL('.env', root);
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const url = process.env.TEST_DATABASE_URL ?? fromFile.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is not set. Add it to .env.');
if (!new URL(url).pathname.endsWith('_test')) throw new Error('The test database name must end in _test.');

const api = new URL('apps/api/', root);
const { connect } = await import(new URL('dist/database.js', api).href);
const { seed } = await import(new URL('dist/seed/seed.js', api).href);
const db = connect(url);
await db.$executeRawUnsafe('DROP SCHEMA IF EXISTS public CASCADE');
await db.$executeRawUnsafe('CREATE SCHEMA public');
await db.$disconnect();
execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
  cwd: fileURLToPath(api),
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'pipe',
});
const fresh = connect(url);
await seed(fresh);
await fresh.$disconnect();

// Stored replies only, whatever .env says. No live LLM is ever called from here.
process.env.DATABASE_URL = url;
process.env.LLM_PROVIDER = 'fake';
process.env.GROQ_API_KEY = '';
await import(new URL('dist/main.js', api).href);
