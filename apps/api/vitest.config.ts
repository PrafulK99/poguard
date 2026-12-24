import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

/** Only this one value is taken from .env, so the tests never hold an API key. */
const envFile = new URL('../../.env', import.meta.url);
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const url = process.env['TEST_DATABASE_URL'] ?? fromFile['TEST_DATABASE_URL'] ?? '';

/** This file locks whole tables, so it runs after the others and never beside them. */
const LOCKS_TABLES = 'test/storage.e2e.ts';
/** Needs the sample data, which the file above must be the first to add. */
const NEEDS_SAMPLES = 'test/check-site.e2e.ts';

export default defineConfig({
  root: import.meta.dirname,
  test: {
    env: { TEST_DATABASE_URL: url, DATABASE_URL: '', GROQ_API_KEY: '' },
    globalSetup: 'test/prepare-database.ts',
    provide: { databaseUrl: url },
    testTimeout: 15_000,
    // Not *.test.ts, so "pnpm test" at the root still runs without a database.
    projects: [
      { extends: true, test: { name: 'api', include: ['test/**/*.e2e.ts'], exclude: [LOCKS_TABLES, NEEDS_SAMPLES] } },
      { extends: true, test: { name: 'storage', include: [LOCKS_TABLES], sequence: { groupOrder: 1 } } },
      { extends: true, test: { name: 'site', include: [NEEDS_SAMPLES], sequence: { groupOrder: 2 } } },
    ],
  },
});
