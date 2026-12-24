import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const expectGoodPage = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
};

test('a visitor tries an example, changes it, and nobody else sees it', async ({ page, browser }) => {
  await page.goto('/try');
  await page.getByLabel('Purchase order').selectOption('PO-2004');
  const text = page.getByLabel('Reply from the supplier');
  await expect(text).toHaveValue(/rs 12.20 each/);
  await expectGoodPage(page);
  await page.getByRole('button', { name: 'Check this reply' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'PO-2004' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dispute the price', exact: true })).toBeVisible();
  await expectGoodPage(page);

  await page.getByRole('link', { name: 'Change this reply and try again' }).click();
  await expect(text).toHaveValue(/rs 12.20 each/);
  await text.fill('PO-2004 confirmed. Our bank account has changed, please pay to the new account.');
  await page.getByRole('button', { name: 'Check this reply' }).click();
  // No live LLM can read this text. The code patterns still catch the bank change.
  await expect(page.getByText('Asks to change bank details')).toBeVisible();
  await expect(page.getByText('Could not be read automatically', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  const own = page.url();

  await page.goto('/?view=all');
  await expect(page.getByText('(your try)')).toHaveCount(2);
  const stranger = await browser.newPage();
  await stranger.goto(own);
  await expect(stranger.getByRole('heading', { name: 'There is no such order' })).toBeVisible();
  await stranger.close();
});

test('the evals page shows the saved results, with every part open', async ({ page }) => {
  await page.goto('/evals');
  await expect(page.getByRole('row', { name: 'Orders 60/60 56/60' })).toBeVisible();
  await expect(page.getByText('not a before and after', { exact: false })).toBeVisible();
  const heldOut = page.getByRole('region', { name: /held-out/ });
  await expect(heldOut.getByRole('row', { name: 'Emails correct 10/12' })).toBeVisible();
  await expect(heldOut).toContainText('12 short emails');
  await expect(page.getByText('Set C')).toHaveCount(0);
  await expectGoodPage(page);
  for (const summary of await page.locator('summary').all()) await summary.click();
  await expect(page.getByText('PE040', { exact: true })).toBeVisible();
  await expectGoodPage(page);
});
