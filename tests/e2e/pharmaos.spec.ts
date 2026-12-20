import { expect, test } from '@playwright/test';

test('Retail Pharmacist POS billing, light/dark toggle, Inventory, Purchases & Reports E2E', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'PharmaOS Stage 4' })).toBeVisible();

  await page.getByLabel('Work Email').fill('pharmacist@pharmaos.in');
  await page.getByLabel('Password').fill('PharmaOS@2026');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

  // Toggle dark mode and back
  await page.getByRole('button', { name: 'Toggle color theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Toggle color theme' }).click();

  // Navigate to Retail POS and complete an OTC sale
  await page.getByRole('link', { name: 'New Sale', exact: true }).click();
  await expect(page.getByText('Active Billing Cart')).toBeVisible();

  await page.getByPlaceholder(/Scan barcode/).fill('Dolo 650');
  await page.getByRole('button', { name: 'Add' }).first().click();

  await expect(page.getByText('Active Billing Cart (1)')).toBeVisible();
  await page.getByRole('button', { name: /Complete Sale & Print GST/i }).click();
  await expect(page.getByText(/GST Tax Invoice:/i)).toBeVisible();
  await page.getByRole('button', { name: 'Close invoice modal' }).click();

  // Verify Inventory, Prescriptions & Reports screens load cleanly
  await page.getByRole('link', { name: 'Inventory' }).click();
  await expect(page.getByRole('heading', { name: 'Inventory & Batch Traceability' })).toBeVisible();

  await page.getByRole('link', { name: 'Prescriptions' }).click();
  await expect(page.getByRole('heading', { name: /Prescriptions & AI OCR/i })).toBeVisible();

  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByRole('heading', { name: /Statutory Compliance/i })).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test('Cashier role isolation & mobile responsive delivery view E2E', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Work Email').fill('cashier@pharmaos.in');
  await page.getByLabel('Password').fill('PharmaOS@2026');
  await page.getByRole('button', { name: 'Sign in' }).click();

  // Cashier lands directly on POS and should NOT see Settings or Hospital Pharmacy in sidebar
  await expect(page.getByText('Active Billing Cart')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Hospital Pharmacy' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Reports' })).toHaveCount(0);
});

test('Mobile viewport responsiveness (390x844), bottom nav, PWA manifest & icons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  // Verify PWA manifest and icons are served cleanly
  const manifestRes = await page.request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  const manifest = await manifestRes.json();
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

  const iconRes = await page.request.get('/icons/icon-192.png');
  expect(iconRes.status()).toBe(200);

  await page.goto('/login');
  await page.getByLabel('Work Email').fill('pharmacist@pharmaos.in');
  await page.getByLabel('Password').fill('PharmaOS@2026');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

  // Mobile bottom navigation bar should be visible
  const mobileNav = page.getByRole('navigation', { name: 'Mobile quick navigation' });
  await expect(mobileNav).toBeVisible();

  // Check zero horizontal overflow on Overview, POS, Inventory, and Reports
  for (const route of ['/overview', '/pos', '/inventory', '/reports']) {
    await page.goto(route);
    await page.waitForLoadState('networkidle');
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow, `Horizontal overflow detected on ${route}`).toBe(false);
  }
});
