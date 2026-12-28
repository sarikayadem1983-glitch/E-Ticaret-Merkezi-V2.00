import { expect, test } from '@playwright/test';
import { newAccount, register } from './helpers';

const overflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;

test('home and menu pages share the wave band; motion can be stopped', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await register(page, newAccount('komuta'));
  await page.goto('/dashboard');

  // Portals: every visible menu page, searchable
  const portals = page.getByRole('region', { name: 'Tüm portallar' });
  await expect(portals.getByRole('link', { name: 'Kâr raporu' })).toHaveAttribute('href', '/reports/profit');
  await portals.getByLabel('Sayfa bul').fill('ETİKET');
  await expect(portals.getByRole('link')).toHaveCount(1);
  await portals.getByLabel('Sayfa bul').fill('zzz');
  await expect(portals.getByText('Bu adla bir sayfa yok.')).toBeVisible();

  // The choice survives a reload and applies to the other pages
  await page.getByRole('button', { name: 'Hareketi durdur' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Hareketi başlat' })).toBeVisible();

  for (const path of ['/orders', '/stock', '/reports/profit', '/integrations', '/users']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Hareketi başlat' })).toBeVisible();
    expect(await page.evaluate(overflow), path).toBeLessThanOrEqual(0);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/dashboard', '/orders', '/reports/profit']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(overflow), `mobile ${path}`).toBeLessThanOrEqual(0);
  }
});
