import { expect, test, type Page } from '@playwright/test';

async function logInAs(page: Page, name: string): Promise<void> {
  await page.goto('/login');
  await page.getByRole('button', { name: `Log in as ${name}` }).click();
  await expect(page.getByRole('heading', { name: 'Stock' })).toBeVisible();
}

test('Carl receives stock and sees no costs', async ({ page }) => {
  await logInAs(page, 'Carl Clerk');
  await expect(page.getByRole('columnheader', { name: 'On hand' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /cost|value/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Valuation' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Operations' }).click();
  await page.getByRole('combobox', { name: 'Item' }).click();
  await page.getByRole('option', { name: /GLV-NIT-M/ }).click();
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText('Stock received')).toBeVisible();
});

test('Ava sees the valuation', async ({ page }) => {
  await logInAs(page, 'Ava Admin');
  await expect(page.getByRole('columnheader', { name: 'Value' })).toBeVisible();
  await page.getByRole('link', { name: 'Valuation' }).click();
  await expect(page.getByRole('heading', { name: 'Valuation' })).toBeVisible();
  await expect(page.getByText(/^Total /)).toBeVisible();
});

test('race demo shows exactly K green dots', async ({ page }) => {
  await logInAs(page, 'Sam Sales');
  await page.getByRole('link', { name: 'Race demo' }).click();
  await page.getByRole('button', { name: 'Run race' }).click();
  await expect(page.getByTestId('dot')).toHaveCount(50);
  await expect(page.locator('[data-testid=dot][data-ok=true]')).toHaveCount(10);
});
