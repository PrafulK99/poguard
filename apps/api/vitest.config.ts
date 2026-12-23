import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

/** Only this one value is taken from .env, so the tests never hold an API key. */
const envFile = new URL('../../.env', import.meta.url);
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const url = process.env['TEST_DATABASE_URL'] ?? fromFile['TEST_DATABASE_URL'] ?? '';

export default defineConfig({
  root: import.meta.dirname,
  test: {
    // Not *.test.ts, so "pnpm test" at the root still runs without a database.
    include: ['test/**/*.e2e.ts'],
    env: { TEST_DATABASE_URL: url, DATABASE_URL: '', GROQ_API_KEY: '' },
    globalSetup: 'test/prepare-database.ts',
    provide: { databaseUrl: url },
    testTimeout: 15_000,
  },
});
