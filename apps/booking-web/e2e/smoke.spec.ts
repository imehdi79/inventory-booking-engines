import { expect, test } from '@playwright/test';

test('log in as Alex, search, hold, confirm with tok_timeout, charged once', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Log in as Alex Agent' }).click();
  await expect(page.getByRole('heading', { name: /Welcome, Alex Agent/ })).toBeVisible();

  await page.getByRole('link', { name: 'Search & book' }).click();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const table = page.getByRole('table', { name: 'Availability' });
  await expect(table).toBeVisible();
  // Alex sees sell only, and the Suite is stop-sold on next Friday.
  await expect(table.getByRole('columnheader', { name: 'Sell' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Net' })).toHaveCount(0);
  await expect(table.getByText('STOP_SELL').first()).toBeVisible();

  await page.getByRole('button', { name: 'Hold Standard Double BAR' }).click();
  await expect(page.getByText(/Hold expires in/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Payment token' }).click();
  await page.getByRole('option', { name: /tok_timeout/ }).click();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText('Confirmed — charged once')).toBeVisible();
});
