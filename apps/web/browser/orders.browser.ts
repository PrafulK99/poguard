import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const openOrder = async (page: Page, poNumber: string) => {
  await page.goto('/?view=all');
  await page.getByRole('link', { name: poNumber }).last().click();
  await expect(page.getByRole('heading', { level: 1, name: poNumber })).toBeVisible();
};
const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
};
const expectNoSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

test('the inbox opens with safety problems and a price dispute in view', async ({ page }) => {
  await page.goto('/');
  const rows = page.getByRole('main').getByRole('listitem');
  await expect(rows).toHaveCount(12);
  await expect(rows.nth(0)).toContainText('Safety problem');
  await expect(rows.nth(1)).toContainText('Asks to change bank details');
  await expect(rows.nth(2)).toContainText('Price ₹12.20, held at ₹12.00');
  await expect(rows.nth(2)).toBeInViewport();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
});

test('the views agree with their counts', async ({ page }) => {
  for (const [name, count] of [['Accepted', 8], ['Accepted by PO reference', 3], ['Decided', 0], ['All', 20]] as const) {
    await page.goto('/');
    await page.getByRole('link', { name: `${name} ${count}`, exact: true }).click();
    await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(count);
  }
});

for (const poNumber of ['PO-2002', 'PO-2003', 'PO-2004', 'PO-2006', 'PO-2008', 'PO-2009', 'PO-2013', 'PO-2017']) {
  test(`${poNumber} is accessible and fits the screen`, async ({ page }) => {
    await openOrder(page, poNumber);
    await expectAccessible(page);
    await expectNoSidewaysScroll(page);
  });
}

test('a value shows its words in the email, by mouse, touch or keyboard', async ({ page, isMobile }) => {
  await openOrder(page, 'PO-2004');
  const price = page.getByRole('button', { name: /₹12.20/ });
  const lit = page.locator('mark[data-active]');
  await (isMobile ? price.tap() : price.hover());
  await expect(lit).toHaveText('rs 12.20 each');
  if (isMobile) {
    await expect(page.getByText('In the email: “rs 12.20 each”')).toBeInViewport();
    return;
  }
  await page.mouse.move(0, 0);
  await expect(lit).toHaveCount(0);
  await page.getByRole('button', { name: /5,000 pieces/ }).focus();
  await page.keyboard.press('Tab');
  await expect(price).toBeFocused();
  await expect(lit).toHaveText('rs 12.20 each');
});

test('the email stays in view on a long order, also in a narrow window or when it is long', async ({ page, isMobile }) => {
  test.skip(isMobile, 'A phone shows the email above the lines');
  const email = page.getByRole('region', { name: 'Email from the supplier' });
  const expectInView = async () => {
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(page.getByRole('button', { name: 'Save decision' })).toBeInViewport();
    await expect(email).toBeInViewport({ ratio: 0.99 });
  };
  for (const width of [1280, 800]) {
    await page.setViewportSize({ width, height: 800 });
    await openOrder(page, 'PO-2008');
    await expectInView();
    await expectNoSidewaysScroll(page);
  }
  // An email taller than the window scrolls inside its own box, to the words of the value.
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.route('**/api/messages/*', async (route) => {
    const response = await route.fetch();
    const order = (await response.json()) as { text: string };
    await route.fulfill({ json: { ...order, text: `${'Hello.\n'.repeat(60)}${order.text}` } });
  });
  await page.reload();
  await page.getByRole('button', { name: /5,000 pieces/ }).hover();
  await expect(page.locator('mark[data-active]').first()).toBeInViewport();
  await expectAccessible(page);
});

test('a safety order is decided with the keyboard, and only this visitor sees it', async ({ page, browser, isMobile }) => {
  test.skip(isMobile, 'A phone has no Tab key');
  await page.goto('/');
  await page.getByRole('link', { name: 'PO-2006' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'PO-2006' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Save decision' }).focus();
  await page.keyboard.press('Enter');
  const accept = page.getByRole('checkbox', { name: 'Accept' });
  await expect(accept).toBeFocused();
  await expectAccessible(page);
  await page.getByRole('checkbox', { name: 'Keep open' }).press('Space');
  await accept.press('Space');
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect(accept).toBeChecked();
  await page.getByLabel('Reason').fill('Checked by phone');
  await expect(page.getByLabel('Draft reply to the supplier')).toHaveValue(/We accept[\s\S]*We do not change bank details by email/);
  await page.getByLabel('Reason').press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'You changed the decision' })).toBeFocused();
  await expect(page.getByText('Asks to change bank details')).toBeVisible();
  await expectAccessible(page);

  await page.goto('/?view=done');
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1);
  const stranger = await browser.newPage();
  await stranger.goto('/?view=done');
  await expect(stranger.getByText('You have not decided any order yet', { exact: false })).toBeVisible();
  await stranger.close();
});

test('a broken API gives a clear message and a way back', async ({ page }) => {
  // Not a 502, which means that the server is still waking up.
  await page.route('**/api/messages**', (route) => route.fulfill({ status: 500, body: 'Broken' }));
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('The server had a problem');
  await expectAccessible(page);
  await page.unroute('**/api/messages**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: 'PO-2007' })).toBeVisible();
});
