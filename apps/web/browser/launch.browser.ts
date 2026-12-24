import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('the security headers of the live site block nothing that the app needs', async ({ page }) => {
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|refused to/i.test(message.text())) blocked.push(message.text());
  });
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("default-src 'self'");
  for (const path of ['/', '/try', '/evals']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  expect(blocked).toEqual([]);
});

test('says that the server is waking up, then opens the page by itself', async ({ page }) => {
  let tries = 0;
  // What the hosts answer while the API starts.
  await page.route('**/api/messages**', async (route) => {
    tries += 1;
    if (tries < 3) await route.fulfill({ status: 503, contentType: 'text/html', body: 'Service waking up' });
    else await route.continue();
  });
  await page.goto('/');
  await expect(page.getByText('The demo server is waking up')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible();
  await expect(page.getByText('The demo server is waking up')).toHaveCount(0);
});
