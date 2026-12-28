import { expect, test } from '@playwright/test';
import {
  APP_ORIGIN,
  SID_COOKIE,
  PASSWORD,
  expireSession,
  login,
  newAccount,
  openMenu,
  randomVkn,
  register,
} from './helpers';

test.describe('authentication and session', () => {
  test('redirects signed-out users to the login page', async ({ page }) => {
    await page.goto('/companies');
    await expect(page).toHaveURL(/\/login\?next=%2Fcompanies$/);
    await expect(page.getByRole('heading', { name: 'Giriş yap' })).toBeVisible();
  });

  test('shows a generic error for wrong credentials', async ({ page }) => {
    await login(page, 'nobody-here@example.com');
    await expect(page.getByText('Email veya şifre hatalı')).toBeVisible();
  });

  test('keeps tokens out of the browser; the session cookie is HttpOnly', async ({
    page,
    context,
  }) => {
    const account = newAccount('cookie');
    await register(page, account);

    const cookies = await context.cookies();
    expect(cookies.map((c) => c.name)).toEqual([SID_COOKIE]);
    const [sid] = cookies;
    expect(sid.httpOnly).toBe(true);
    expect(sid.secure).toBe(APP_ORIGIN.startsWith('https:'));
    expect(sid.sameSite).toBe('Lax');
    expect(sid.path).toBe('/');

    expect(await page.evaluate(() => document.cookie)).not.toContain('tm_sid');
    const storage = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(storage).not.toMatch(/eyJ|token/i);

    const session = await page.request.get('/api/session');
    expect(await session.text()).not.toMatch(/accessToken|refreshToken|eyJ/);
  });

  test('rejects cross-site state-changing requests (CSRF)', async ({ page }) => {
    await register(page, newAccount('csrf'));
    const forged = await page.request.post('/api/bff/companies', {
      headers: { Origin: 'https://evil.example', 'x-tm-csrf': '1' },
      data: {},
    });
    expect(forged.status()).toBe(403);
    const noHeader = await page.request.post('/api/bff/companies', {
      headers: { Origin: APP_ORIGIN },
      data: {},
    });
    expect(noHeader.status()).toBe(403);
  });

  test('issues a new session id at login (no session fixation) and logout ends it', async ({
    page,
    context,
  }) => {
    const account = newAccount('fixation');
    await register(page, account);
    const first = (await context.cookies())[0].value;

    await (await openMenu(page, 'Kullanıcı menüsü', 'Çıkış yap')).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await context.cookies()).toHaveLength(0);

    // The old id is dead server-side even if an attacker kept a copy.
    await context.addCookies([
      { name: SID_COOKIE, value: first, url: APP_ORIGIN, secure: APP_ORIGIN.startsWith('https:') },
    ]);
    expect((await page.request.get('/api/session')).status()).toBe(401);

    await login(page, account.email);
    await expect(page).toHaveURL(/\/dashboard$/);
    const second = (await context.cookies()).find((c) => c.name === SID_COOKIE);
    expect(second?.value).not.toBe(first);
  });
});

test.describe('company management', () => {
  test('create, view, edit, select and deactivate a company', async ({ page }) => {
    const account = newAccount('crud');
    await register(page, account);
    await expect(page.getByRole('heading', { name: 'Hoş geldiniz, Ayşe' })).toBeVisible();
    await expect(page.getByText('Henüz firma eklenmedi')).toBeVisible();

    // Create
    await page.getByRole('link', { name: 'Yeni firma' }).click();
    const vkn = randomVkn();
    await page.getByLabel('Ticari unvan').fill('Anadolu Ticaret A.Ş.');
    const wrongCheckDigit = vkn.slice(0, 9) + String((Number(vkn[9]) + 1) % 10);
    await page.getByLabel('VKN / TCKN').fill(wrongCheckDigit);
    await page.getByLabel('Vergi dairesi').fill('Kadıköy');
    await page.locator('#addressLine').fill('Moda Caddesi No: 12');
    await page.getByLabel('İlçe').fill('Kadıköy');
    await page.locator('#city').fill('İstanbul');
    await page.getByRole('button', { name: 'Firmayı kaydet' }).click();
    // Client-side check digit validation runs before any request.
    await expect(page.getByText('Vergi numarası geçersiz')).toBeVisible();
    await page.getByLabel('VKN / TCKN').fill(vkn);
    await page.getByRole('button', { name: 'Firmayı kaydet' }).click();

    // Detail
    await expect(page.getByRole('heading', { name: 'Anadolu Ticaret A.Ş.' })).toBeVisible();
    await expect(page.getByText(vkn)).toBeVisible();
    await expect(page.getByText('Aktif', { exact: true })).toBeVisible();

    // Edit
    await page.getByRole('link', { name: 'Düzenle' }).click();
    await expect(page.getByLabel('VKN / TCKN')).toBeDisabled();
    await page.locator('#city').fill('Ankara');
    await page.getByRole('button', { name: 'Değişiklikleri kaydet' }).click();
    await expect(page.getByText('Kadıköy / Ankara')).toBeVisible();

    // List and search
    // Firmalar sits under the Entegrasyonlar section of the menu.
    const integrations = page.getByRole('button', { name: 'Entegrasyonlar', exact: true });
    if ((await integrations.getAttribute('aria-expanded')) !== 'true') await integrations.click();
    await page.getByRole('navigation', { name: 'Ana menü' }).getByRole('link', { name: 'Firmalar' }).click();
    await page.getByLabel('Firma ara').fill(vkn);
    await expect(page.getByRole('link', { name: 'Anadolu Ticaret A.Ş.' })).toBeVisible();

    // Company selector
    await (await openMenu(page, 'Firma seç', /Anadolu Ticaret A\.Ş\./)).click();
    await expect(page.getByRole('button', { name: 'Firma seç' })).toContainText(
      'Anadolu Ticaret A.Ş.',
    );

    // Duplicate tax number
    await page.goto('/companies/new');
    await page.getByLabel('Ticari unvan').fill('Kopya Firma');
    await page.getByLabel('VKN / TCKN').fill(vkn);
    await page.getByLabel('Vergi dairesi').fill('Kadıköy');
    await page.locator('#addressLine').fill('Moda Caddesi No: 12');
    await page.getByLabel('İlçe').fill('Kadıköy');
    await page.locator('#city').fill('İstanbul');
    await page.getByRole('button', { name: 'Firmayı kaydet' }).click();
    await expect(page.getByText('Bu vergi numarasıyla kayıtlı bir firma zaten var')).toBeVisible();

    // Deactivate
    await page.goto('/companies');
    await page.getByLabel('Firma ara').fill(vkn);
    await page.getByRole('link', { name: 'Anadolu Ticaret A.Ş.' }).click();
    await page.getByRole('button', { name: 'Pasife al' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Pasife al' }).click();
    await expect(page.getByText('Bu firma pasif.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aktifleştir' })).toBeVisible();

    // With a company the home page leaves the welcome state and shows live work
    await page.getByRole('link', { name: 'Komuta Merkezi' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Önümüzdeki 8 saatte süresi dolan sipariş yok',
    );
    await expect(page.getByText('Henüz firma eklenmedi')).toHaveCount(0);
  });

  test('another tenant cannot see the company (tenant isolation)', async ({ browser }) => {
    const owner = await browser.newContext();
    const ownerPage = await owner.newPage();
    await register(ownerPage, newAccount('iso-a'));
    const created = await ownerPage.request.post('/api/bff/companies', {
      headers: { Origin: APP_ORIGIN, 'x-tm-csrf': '1' },
      data: {
        legalName: 'Gizli Firma Ltd. Şti.',
        taxNumber: randomVkn(),
        taxOffice: 'Çankaya',
        addressLine: 'Atatürk Bulvarı No 1',
        district: 'Çankaya',
        city: 'Ankara',
      },
    });
    expect(created.status()).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await register(otherPage, newAccount('iso-b'));
    await otherPage.goto(`/companies/${data.id}`);
    await expect(otherPage.getByText('Firma bulunamadı')).toBeVisible();
    const api = await otherPage.request.get(`/api/bff/companies/${data.id}`);
    expect(api.status()).toBe(404);
    const list = await otherPage.request.get('/api/bff/companies?search=Gizli');
    expect(((await list.json()) as { data: unknown[] }).data).toEqual([]);

    await owner.close();
    await other.close();
  });

  test('password field is never prefilled and stays masked', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByLabel('Şifre')).toHaveAttribute('type', 'password');
    await expect(page.getByLabel('Şifre')).toHaveValue('');
    expect(PASSWORD).toBeTruthy();
  });
});

test.describe('security headers and reload', () => {
  test('session survives a reload and the page raises no CSP violations', async ({
    page,
  }) => {
    const violations: string[] = [];
    page.on('console', (msg) => {
      if (/Content Security Policy|Refused to/i.test(msg.text())) violations.push(msg.text());
    });
    const response = await page.goto('/login');
    const headers = response!.headers();
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-powered-by']).toBeUndefined();

    await register(page, newAccount('reload'));
    await expect(page.getByText('Henüz firma eklenmedi')).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText('Henüz firma eklenmedi')).toBeVisible();
    expect(violations).toEqual([]);
  });
});

test.describe('unauthorized access and session expiry', () => {
  const sameOrigin = { Origin: APP_ORIGIN, 'x-tm-csrf': '1' };

  test('BFF refuses API calls without a valid session', async ({ page, context }) => {
    expect((await page.request.get('/api/bff/companies')).status()).toBe(401);
    expect((await page.request.get('/api/session')).status()).toBe(401);

    // A well-formed but unknown (forged) session id gets nothing either.
    await context.addCookies([
      { name: SID_COOKIE, value: 'A'.repeat(43), url: APP_ORIGIN, secure: APP_ORIGIN.startsWith('https:') },
    ]);
    expect((await page.request.get('/api/bff/companies')).status()).toBe(401);
    expect(
      (await page.request.post('/api/bff/companies', { headers: sameOrigin, data: {} })).status(),
    ).toBe(401);
  });

  test('BFF is not an open proxy', async ({ page }) => {
    await register(page, newAccount('proxy'));
    for (const path of [
      '/api/bff/auth/refresh',
      '/api/bff/auth/logout',
      '/api/bff/audit-logs',
      '/api/bff/metrics',
      '/api/bff/companies/..%2Fauth%2Fme',
      '/api/bff/companies/not-a-uuid',
    ]) {
      const res = await page.request.get(path);
      expect(res.status(), path).toBe(404);
    }
    expect(
      (await page.request.post('/api/bff/auth/refresh', { headers: sameOrigin, data: {} })).status(),
    ).toBe(404);
    expect((await page.request.get('/api/bff/companies?evil=1')).status()).toBe(400);
  });

  test('an expired session signs the user out safely', async ({ page, context }) => {
    await register(page, newAccount('expiry'));
    await expect(page.getByText('Henüz firma eklenmedi')).toBeVisible();
    const sid = (await context.cookies()).find((c) => c.name === SID_COOKIE)!.value;

    // Leave the page first: a dashboard request still in flight would get the 401 and
    // redirect to /login on its own, aborting the navigation below.
    await page.goto('about:blank');
    await expireSession(sid);
    expect((await page.request.get('/api/bff/companies')).status()).toBe(401);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
    expect((await context.cookies()).find((c) => c.name === SID_COOKIE)).toBeUndefined();
  });
});
