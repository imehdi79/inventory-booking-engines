import { expect, test, type Page } from '@playwright/test';

// Screenshots for docs/media, taken against the real API (playwright.real.config.ts only).
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `../../docs/media/booking-${name}.png`, fullPage: true });

async function logInAs(page: Page, name: string): Promise<void> {
  await page.goto('/login');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: `Log in as ${name}` }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`Welcome, ${name}`) })).toBeVisible();
}

async function visit(page: Page, path: string, name: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await shot(page, name);
}

test.use({ viewport: { width: 1440, height: 900 } });

test('booking screenshots', async ({ page }) => {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await shot(page, 'login');

  await logInAs(page, 'Alex Agent');
  await page.getByRole('link', { name: 'Search & book' }).click();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Availability' })).toBeVisible();
  await shot(page, 'search-agent-sell-only');
  await page.getByRole('button', { name: 'Hold Standard Double BAR' }).click();
  await page.getByRole('combobox', { name: 'Payment token' }).click();
  await page.getByRole('option', { name: /tok_timeout/ }).click();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText('Confirmed — charged once')).toBeVisible();
  await shot(page, 'confirm-charged-once');

  await logInAs(page, 'Hana Admin');
  await visit(page, '/bookings', 'bookings-hotel');
  await page.getByRole('link', { name: /^BK-/ }).first().click();
  await page.waitForURL(/\/bookings\/[^/]+$/);
  await page.waitForLoadState('networkidle');
  await shot(page, 'booking-detail-timeline');
  await visit(page, '/ari', 'ari-calendar');
  await visit(page, '/contracts', 'contracts-allotments');
  await visit(page, '/channel', 'channel-sync-log');

  await logInAs(page, 'Maya Manager');
  await page.goto('/race');
  await page.getByRole('button', { name: /Run race/ }).click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  await shot(page, 'race-demo');
});
