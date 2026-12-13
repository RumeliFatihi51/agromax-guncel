import { expect, test } from '@playwright/test';

test('English is the default and the language selector persists Turkish and English', async ({ page }) => {
  await page.goto('/#assistant');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('main h1')).toContainText('Filiz');
  await page.getByRole('button', { name: 'Account and workspace', exact: true }).click();
  await expect(page.getByLabel('App language')).toHaveValue('en');
  await page.getByLabel('App language').selectOption('tr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
  await page.reload();
  await page.getByRole('button', { name: 'Hesap ve işletme', exact: true }).click();
  await expect(page.getByLabel('Uygulama dili')).toHaveValue('tr');
  await page.getByLabel('Uygulama dili').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  for (const route of ['overview', 'fields', 'satellite', 'twin', 'flight', 'assistant', 'terra-brain']) {
    await page.goto('/#' + route);
    await expect(page.locator('main h1').first()).toBeVisible();
    await expect(page.getByText('This workspace could not be opened.', { exact: true })).toHaveCount(0);
  }
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
});
