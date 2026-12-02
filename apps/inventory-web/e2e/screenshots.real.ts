import { expect, test, type Page } from '@playwright/test';

// Screenshots for docs/media, taken against the real API (playwright.real.config.ts only).
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `../../docs/media/inventory-${name}.png`, fullPage: true });

async function logInAs(page: Page, name: string): Promise<void> {
  await page.goto('/login');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: `Log in as ${name}` }).click();
  await expect(page.getByRole('heading', { name: 'Stock' })).toBeVisible();
}

async function visit(page: Page, path: string, name: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await shot(page, name);
}

test.use({ viewport: { width: 1440, height: 900 } });

test('inventory screenshots', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await shot(page, 'login');
  await logInAs(page, 'Carl Clerk');
  await page.waitForLoadState('networkidle');
  await shot(page, 'stock-clerk-no-costs');

  await logInAs(page, 'Ava Admin');
  await page.waitForLoadState('networkidle');
  await shot(page, 'stock-admin-with-costs');
  await page
    .getByRole('link', { name: /SAL-500/ })
    .first()
    .click();
  await page.waitForLoadState('networkidle');
  await shot(page, 'item-detail-ledger');
  await visit(page, '/operations', 'operations');
  await visit(page, '/approvals', 'approvals');
  await visit(page, '/valuation', 'valuation');
  await visit(page, '/integrity', 'integrity');

  await page.goto('/race');
  await page.getByRole('button', { name: 'Run race' }).click();
  await expect(page.locator('[data-testid=dot][data-ok=true]')).toHaveCount(10);
  await shot(page, 'race-demo');
});
