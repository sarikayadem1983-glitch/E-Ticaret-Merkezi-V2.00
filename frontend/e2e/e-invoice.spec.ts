import { expect, test } from '@playwright/test';
import { createCompany, newAccount, register } from './helpers';

/**
 * FKC-02: e-invoice screens. Draft → issue → unknown/resolve runs against the fake
 * provider in the backend e2e suite (e-invoice.e2e-spec.ts); this covers the web flow:
 * menu, integrator account with write-only credentials, and both list views.
 */
test.describe('e-Fatura (FKC-02)', () => {
  test('owner adds an integrator account and sees the invoice lists', async ({ page }) => {
    await register(page, newAccount('efatura'));
    const companyId = await createCompany(page, 'Fatura Test Ltd. Şti.');

    // Menu entry for einvoice:manage (owner has '*').
    await page.goto('/dashboard');
    const menu = page.getByRole('navigation', { name: 'Ana menü' });
    await menu.getByRole('button', { name: 'Fatura', exact: true }).click();
    await expect(menu.getByRole('link', { name: 'Fatura listesi', exact: true })).toBeVisible();

    await page.goto(`/companies/${companyId}/e-invoice`);
    await expect(page.getByText('Entegratör hesabı yok')).toBeVisible();
    await page.getByRole('button', { name: 'Hesap ekle' }).click();
    await page.getByLabel('Portal e-postası').fill('portal@example.com');
    await page.getByLabel('Portal parolası').fill('Gizli-Parola-1');
    await page.getByLabel('e-Arşiv serisi').fill('ear');
    await page.getByRole('button', { name: 'Kaydet' }).click();
    await expect(page.getByText('Entegratör hesabı eklendi')).toBeVisible();

    // Credentials are write-only: the password never comes back to the page.
    await expect(page.getByText('Trendyol E-Faturam')).toBeVisible();
    await expect(page.getByText('e-Arşiv EAR')).toBeVisible();
    expect(await page.content()).not.toContain('Gizli-Parola-1');

    await page.getByRole('button', { name: 'Düzenle' }).click();
    await expect(page.getByLabel('Portal parolası')).toHaveValue('');
    await page.getByRole('button', { name: 'Vazgeç' }).click();

    await page.getByRole('link', { name: 'Faturalar' }).click();
    await expect(page).toHaveURL(new RegExp(`/e-invoices\\?company=${companyId}`));
    await expect(page.getByRole('tab', { name: 'Faturası kesilmemiş' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('Faturası kesilmemiş sipariş yok')).toBeVisible();

    await page.getByRole('tab', { name: 'Faturalar' }).click();
    await expect(page.getByText('Henüz fatura yok')).toBeVisible();
    await page.getByLabel('Fatura durumu').selectOption('unknown');
    await expect(page.getByText('Sonuç bulunamadı')).toBeVisible();
  });

  test('an unknown invoice id shows not found', async ({ page }) => {
    await register(page, newAccount('efatura-404'));
    await page.goto('/e-invoices/00000000-0000-4000-8000-000000000000');
    await expect(page.getByText('Fatura bulunamadı.')).toBeVisible();
  });
});
