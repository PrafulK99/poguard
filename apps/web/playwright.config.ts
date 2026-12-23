import { defineConfig } from '@playwright/test';

const API_PORT = 3100;
const WEB_PORT = 5174;

/**
 * The built web app, proxy, API and database, in the Edge that Windows already has. It uses the test
 * database and its own ports, so a running dev server is left alone. Do not run it beside test:api.
 */
export default defineConfig({
  testDir: 'browser',
  testMatch: '*.browser.ts',
  fullyParallel: true,
  workers: 1,
  // Generous, so a busy computer is not mistaken for a broken page.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: 'line',
  use: { baseURL: `http://localhost:${WEB_PORT}`, channel: 'msedge', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @poguard/api build && node browser/start-api.mjs',
      url: `http://localhost:${API_PORT}/health`,
      env: { PORT: String(API_PORT) },
      timeout: 120_000,
    },
    {
      command: `pnpm exec vite build && pnpm exec vite preview --port ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}`,
      env: { API_URL: `http://localhost:${API_PORT}` },
      timeout: 120_000,
    },
  ],
});
