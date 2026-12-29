import { type Page, expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { type Account, newAccount, randomVkn, register, withOwnerDb } from './helpers';

/** Marketplace readings and orders that normally come from a sync job. */
async function seed(account: Account) {
  const ids = {
    company: randomUUID(),
    channel: randomUUID(),
    product: randomUUID(),
    variants: [randomUUID(), randomUUID()],
  };
  const tag = account.slug.slice(-10);
  await withOwnerDb(async (c) => {
    const { rows } = await c.query('SELECT id FROM tenants WHERE slug = $1', [account.slug]);
    const tenant = rows[0].id;
    await c.query(
      `INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
       VALUES ($1, $2, 'Deneme Ticaret A.Ş.', $3, 'Kadıköy', 'Moda Cad. No: 1', 'Kadıköy', 'İstanbul', now())`,
      [ids.company, tenant, randomVkn()],
    );
    await c.query(
      `INSERT INTO channel_accounts (id, tenant_id, company_id, channel, name, credentials_ciphertext, credentials_iv, credentials_tag, wrapped_dek, dek_iv, dek_tag, kek_id, credentials_hint, updated_at)
       VALUES ($1, $2, $3, 'trendyol', 'Deneme Mağaza', decode('00', 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), decode(repeat('00', 32), 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), 'k1', '{}', now())`,
      [ids.channel, tenant, ids.company],
    );
    await c.query(
      `INSERT INTO products (id, tenant_id, company_id, name, updated_at) VALUES ($1, $2, $3, 'Şarj Aleti', now())`,
      [ids.product, tenant, ids.company],
    );
    for (const [i, variant] of ids.variants.entries()) {
      await c.query(
        `INSERT INTO product_variants (id, tenant_id, company_id, product_id, sku, barcode, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())`,
        [variant, tenant, ids.company, ids.product, `SKU-${tag}-${i}`, `BC-${tag}-${i}`],
      );
      await c.query(
        `INSERT INTO channel_buybox (id, tenant_id, company_id, channel_account_id, channel, variant_id, barcode, buybox_order, buybox_price, has_multiple_seller, checked_at)
         VALUES ($1, $2, $3, $4, 'trendyol', $5, $6, $7, 185.50, true, now())`,
        [randomUUID(), tenant, ids.company, ids.channel, variant, `BC-${tag}-${i}`, i + 1],
      );
    }
    for (const [ext, status, text, answer] of [
      ['1', 'WAITING', 'Garantisi var mı?', null],
      ['2', 'ANSWERED', 'Kablo dahil mi?', 'Evet, kutuda kablo var.'],
    ]) {
      await c.query(
        `INSERT INTO channel_questions (id, tenant_id, company_id, channel_account_id, channel, external_id, status, question_text, answer_text, asked_at)
         VALUES ($1, $2, $3, $4, 'trendyol', $5, $6, $7, $8, now())`,
        [randomUUID(), tenant, ids.company, ids.channel, ext, status, text, answer],
      );
    }
    // Eight loss orders fill the first page of the exception list; the rule's order comes after them.
    for (let i = 0; i < 9; i += 1) {
      const loss = i < 8;
      await c.query(
        `INSERT INTO orders (id, tenant_id, company_id, channel, status, currency, subtotal, total, ordered_at, net_profit, profit_margin, exception_type, exception_note, updated_at)
         VALUES ($1, $2, $3, 'manual', 'created', 'TRY', 100, 100, now(), $4, $5, $6, $7, now())`,
        [
          randomUUID(), tenant, ids.company, loss ? -20 : 4, loss ? -20 : 4,
          loss ? 'LOSS_ORDER' : null, loss ? 'Net kâr sıfırın altında' : null,
        ],
      );
    }
    await c.query(
      `INSERT INTO rule_engine_rules (id, tenant_id, name, category, is_active, priority, conditions_json, actions_json)
       VALUES ($1, $2, 'Düşük marj', 'FINANCE', true, 1, $3, $4)`,
      [
        randomUUID(), tenant,
        JSON.stringify([{ field: 'profit_margin', operator: '<', value: 10 }]),
        JSON.stringify([{ type: 'HOLD_INVOICE' }, { type: 'FLAG_EXCEPTION', note: 'Marj düşük' }]),
      ],
    );
  });
}

/** Fails the test on any uncaught error in the page. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('müşteri soruları, Buybox ve kural uygulama ekranları gerçek veriyle çalışır', async ({ page }) => {
  const errors = watchErrors(page);
  const account = newAccount('insights');
  await register(page, account);
  await seed(account);

  await page.goto('/qa-reviews');
  await expect(page.getByText('Garantisi var mı?')).toBeVisible();

  // Answering is a live marketplace write: the request is caught here, never sent.
  const answers: unknown[] = [];
  await page.route(/\/trendyol\/questions\/[0-9a-f-]+\/answer$/, (route) => {
    answers.push(route.request().postDataJSON());
    return route.fulfill({
      status: 504,
      json: { error: { code: 'CHANNEL_RESULT_UNKNOWN', message: 'Yanıt gitmiş olabilir' } },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Yanıtla' }).click();
  await page.getByLabel('Yanıtınız').fill('Evet, iki yıl garantilidir.');
  await page.getByRole('button', { name: 'Önizle' }).click();
  const preview = page.getByRole('dialog');
  await expect(preview).toContainText('Evet, iki yıl garantilidir.');
  await expect(preview).toContainText('müşteri görür');
  expect(answers).toEqual([]);
  const send = preview.getByRole('button', { name: "Trendyol'a gönder" });
  await expect(send).toBeInViewport();
  await send.click();
  await expect(preview.getByRole('alert')).toContainText('Yanıt gitmiş olabilir');
  await expect(send).toBeDisabled();
  expect(answers).toEqual([{ text: 'Evet, iki yıl garantilidir.' }]);
  await preview.getByRole('button', { name: 'Vazgeç' }).click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.goto('/buybox');
  await expect(page.getByRole('cell', { name: /Kaybedildi \(#2\)/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Kazanan \(#1\)/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Kaybedilen' }).click();
  await expect(page.getByRole('cell', { name: /Kazanan \(#1\)/ })).toHaveCount(0);

  await page.goto('/rules');
  await expect(page.getByRole('button', { name: 'Şimdi uygula' })).toBeEnabled();
  await expect(page.getByText('henüz uygulanmaz')).toHaveCount(0);
  await page.getByRole('button', { name: 'Şimdi uygula' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Kesilmiş fatura, kargo, stok, fiyat ve ürün adı doğrudan değişmez');
  await dialog.getByRole('button', { name: 'Şimdi uygula' }).click();
  await expect(page.getByText(/9 sipariş: 1 işaretlendi, \d+ fatura durduruldu, .*8 zaten işaretli/)).toBeVisible();

  // The flagged order is the least urgent, so it is on the second page of the queue.
  await page.goto('/dashboard');
  await expect(page.getByText('Sayfa 1/2')).toBeVisible();
  await page.getByRole('button', { name: 'Sonraki' }).click();
  await expect(page.getByText('Kural uyarısı')).toBeVisible();
  await page.getByRole('button', { name: 'İşareti kaldır' }).click();
  await expect(page.getByText('Kural uyarısı kaldırıldı')).toBeVisible();
  // Page 2 is empty now, so the list falls back to the only page left.
  await expect(page.getByRole('button', { name: 'İşareti kaldır' })).toHaveCount(0);
  await expect(page.getByText('Zararına sipariş').first()).toBeVisible();

  expect(errors).toEqual([]);
});
