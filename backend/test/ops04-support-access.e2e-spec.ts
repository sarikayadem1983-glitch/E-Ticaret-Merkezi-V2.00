import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { vi } from 'vitest';
import type { App } from 'supertest/types.js';
import {
  currentTotpStep,
  generateTotpCode,
} from './../src/auth/totp.engine.js';
import { MembershipsRepository } from './../src/memberships/memberships.repository.js';
import { PlatformAdminService } from './../src/platform/platform-admin.service.js';
import { PlatformStoresService } from './../src/platform/platform-stores.service.js';
import {
  SUPPORT_VIEWS,
  SupportViewsRepository,
} from './../src/platform/support-views.repository.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9-Platform';
const OWNER_PASSWORD = 'Correct-Horse-9';
/** Field names that must never appear in anything support reads. */
const FORBIDDEN =
  /password|totp|secret|token|credential|ciphertext|wrappedDek|hint|customer|address|taxNumber|phone|tracking|payload|stats|before|after|ipAddress|userAgent|purchaseCost/i;

describe('OPS-04 support access (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ops04x-a-${run}`, `ops04x-b-${run}`];
  const emails = [`sup-${run}@platform.test`, `sup2-${run}@platform.test`];
  const saved = process.env.PLATFORM_JWT_SECRET;
  let platform: string;
  let other: string;
  const store: { id: string; token: string }[] = [];
  let grantId: string;
  const secrets: string[] = [];

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const ask = (tenantId: string, token = platform, extra: object = {}) =>
    http()
      .post('/api/v1/platform/support')
      .set(bearer(token))
      .send({ tenantId, reason: 'sorun inceleme', ...extra });
  const read = (grant: string, view: string, token = platform) =>
    http().get(`/api/v1/platform/support/${grant}/${view}`).set(bearer(token));
  const owner = (path: string, body: object = {}, i = 0) =>
    http()
      .post(`/api/v1/support-access/${path}`)
      .set(bearer(store[i].token))
      .send(body);
  const rows = async (sql: string, params: unknown[]) => {
    const pool = ownerPool();
    try {
      return (await pool.query(sql, params)).rows as Record<string, unknown>[];
    } finally {
      await pool.end();
    }
  };
  const keys = (value: unknown, out: string[] = []): string[] => {
    if (Array.isArray(value)) value.forEach((v) => keys(v, out));
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        out.push(k);
        keys(v, out);
      }
    }
    return out;
  };

  beforeAll(async () => {
    process.env.PLATFORM_JWT_SECRET = randomBytes(32).toString('base64');
    app = await createTestApp();
    const admins = app.get(PlatformAdminService);
    const tokens: string[] = [];
    for (const email of emails) {
      const { secret } = await admins.create(email, PASSWORD);
      secrets.push(secret);
      const res = await http()
        .post('/api/v1/platform/auth/login')
        .send({
          email,
          password: PASSWORD,
          code: generateTotpCode(secret, currentTotpStep()),
        })
        .expect(200);
      tokens.push(res.body.data.accessToken as string);
    }
    [platform, other] = tokens;
    for (const slug of slugs) {
      const res = await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: OWNER_PASSWORD,
      });
      const token = res.body.data.accessToken as string;
      const me = await http()
        .get('/api/v1/auth/me')
        .set(bearer(token))
        .expect(200);
      store.push({ token, id: me.body.data.tenantId as string });
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
    const pool = ownerPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL app.allow_audit_purge = 'on'");
      await client.query(
        'DELETE FROM platform_audit_logs WHERE admin_id IN (SELECT id FROM platform_admins WHERE email = ANY($1))',
        [emails],
      );
      await client.query('DELETE FROM platform_admins WHERE email = ANY($1)', [
        emails,
      ]);
      await client.query('COMMIT');
    } finally {
      client.release();
      await pool.end();
    }
    if (saved === undefined) delete process.env.PLATFORM_JWT_SECRET;
    else process.env.PLATFORM_JWT_SECRET = saved;
  });

  /** One row for every view; the sentinels are what support must never see. */
  const seed = async (tenantId: string, tag: string) => {
    const [company, product, variant, account, customer, order] = Array.from(
      { length: 6 },
      () => randomUUID(),
    );
    await rows(
      `INSERT INTO companies (id, tenant_id, legal_name, tax_number, tax_office, address_line, district, city, updated_at)
       VALUES ($1, $2, $3, '1234567890', 'Merkez', 'SIZINTI-adres', 'Merkez', 'Ankara', now())`,
      [company, tenantId, `Destek ${tag}`],
    );
    await rows(
      `INSERT INTO products (id, tenant_id, company_id, name, updated_at) VALUES ($1, $2, $3, $4, now())`,
      [product, tenantId, company, `Ürün ${tag}`],
    );
    await rows(
      `INSERT INTO product_variants (id, tenant_id, company_id, product_id, sku, purchase_cost, cost_currency, purchase_cost_updated_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 987.65, 'TRY', now(), now())`,
      [variant, tenantId, company, product, `SKU-${tag}`],
    );
    await rows(
      `INSERT INTO channel_accounts (id, tenant_id, company_id, channel, name, credentials_ciphertext, credentials_iv,
         credentials_tag, wrapped_dek, dek_iv, dek_tag, kek_id, credentials_hint, updated_at)
       VALUES ($1, $2, $3, 'trendyol', $4, 'SIZINTI', decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), decode(repeat('00', 32), 'hex'), decode(repeat('00', 12), 'hex'), decode(repeat('00', 16), 'hex'), 'k1', '{"apiKey":"SIZINTI-ipucu"}', now())`,
      [account, tenantId, company, `Kanal ${tag}`],
    );
    await rows(
      `INSERT INTO sync_jobs (id, tenant_id, company_id, channel_account_id, kind, idempotency_key, payload, updated_at)
       VALUES ($1, $2, $3, $4, 'connection-test', $5, '{"not":"SIZINTI-yuk"}', now())`,
      [randomUUID(), tenantId, company, account, `k-${tag}`],
    );
    await rows(
      `INSERT INTO customers (id, tenant_id, company_id, channel, external_customer_id, district, updated_at)
       VALUES ($1, $2, $3, 'trendyol', 'SIZINTI-musteri', 'SIZINTI-ilce', now())`,
      [customer, tenantId, company],
    );
    await rows(
      `INSERT INTO orders (id, tenant_id, company_id, channel, external_order_no, currency, subtotal, total, ordered_at,
         tracking_no, customer_id, updated_at)
       VALUES ($1, $2, $3, 'trendyol', $4, 'TRY', 10, 10, now(), 'SIZINTI-kargo', $5, now())`,
      [order, tenantId, company, `NO-${tag}`, customer],
    );
  };

  it('refuses store tokens on every operator route', async () => {
    const id = randomUUID();
    for (const { token } of store) {
      await ask(store[0].id, token).expect(401);
      await http()
        .get('/api/v1/platform/support')
        .set(bearer(token))
        .expect(401);
      for (const view of SUPPORT_VIEWS) {
        await read(id, view, token).expect(401);
      }
    }
    await http()
      .get('/api/v1/support-access')
      .set(bearer(platform))
      .expect(401);
  });

  it('gives no data before the owner approves', async () => {
    await ask(store[0].id, platform, { minutes: 241 }).expect(422);
    const res = await ask(store[0].id).expect(201);
    grantId = res.body.data.id as string;
    expect(res.body.data).toMatchObject({ status: 'pending', minutes: 60 });
    await ask(store[0].id).expect(409);
    await read(grantId, 'overview').expect(403);
  });

  it('needs the owner and the owner password to approve', async () => {
    // Another store cannot see or decide the request.
    await owner(`${grantId}/approve`, { password: OWNER_PASSWORD }, 1).expect(
      404,
    );
    const theirs = await http()
      .get('/api/v1/support-access')
      .set(bearer(store[1].token))
      .expect(200);
    expect(theirs.body.data).toEqual([]);
    await owner(`${grantId}/approve`, { password: 'yanlis-parola' }).expect(
      403,
    );
    await read(grantId, 'overview').expect(403);
    const res = await owner(`${grantId}/approve`, {
      password: OWNER_PASSWORD,
    }).expect(200);
    const left =
      new Date(res.body.data.expiresAt as string).getTime() - Date.now();
    expect(left).toBeGreaterThan(55 * 60_000);
    expect(left).toBeLessThanOrEqual(60 * 60_000);
    await owner(`${grantId}/approve`, { password: OWNER_PASSWORD }).expect(409);
  });

  it('shows the views without any forbidden field, and records each read', async () => {
    await seed(store[0].id, 'AAA');
    await seed(store[1].id, 'BBB');
    for (const view of SUPPORT_VIEWS) {
      const res = await read(grantId, view).expect(200);
      expect(keys(res.body.data).filter((k) => FORBIDDEN.test(k))).toEqual([]);
      const body = JSON.stringify(res.body);
      expect(body).not.toMatch(/SIZINTI|987\.65|1234567890/);
      // Nothing of the other store, and every view has something to show.
      expect(body).not.toContain('BBB');
      expect(body).not.toContain(store[1].id);
      if (view !== 'overview') expect(res.body.data.length).toBeGreaterThan(0);
    }
    const users = await read(grantId, 'users').expect(200);
    expect(users.body.data[0].email).toBe(`o***@test.local`);
    const companies = await read(grantId, 'companies').expect(200);
    expect(companies.body.data[0].legalName).toBe('Destek AAA');
    await read(grantId, 'credentials').expect(400);

    const audit = await rows(
      "SELECT ip_address, user_agent FROM audit_logs WHERE tenant_id = $1 AND action = 'PII_READ'",
      [store[0].id],
    );
    expect(audit).toHaveLength(SUPPORT_VIEWS.length + 2);

    for (const row of audit) {
      expect(row).toEqual({ ip_address: null, user_agent: null });
    }
  });

  it("is valid only for the asking operator and that store's data", async () => {
    await read(grantId, 'overview', other).expect(404);
    const res = await read(grantId, 'overview').expect(200);
    expect(res.body.data.slug).toBe(slugs[0]);
  });

  it('cannot write inside the read transaction', async () => {
    const views = app.get(SupportViewsRepository);
    await expect(
      TenantContext.run(store[0].id, () =>
        views.readOnly((tx) =>
          tx.company.updateMany({ data: { city: 'İzmir' } }),
        ),
      ),
    ).rejects.toThrow(/read-only/i);
  });

  it('ends at once on suspension, expiry and revocation', async () => {
    const active = (value: boolean) =>
      rows('UPDATE tenants SET is_active = $2 WHERE id = $1', [
        store[0].id,
        value,
      ]);
    await active(false);
    await read(grantId, 'overview').expect(403);
    await active(true);
    await read(grantId, 'overview').expect(200);

    await rows(
      "UPDATE support_access_grants SET expires_at = now() - interval '1 second' WHERE id = $1",
      [grantId],
    );
    await read(grantId, 'overview').expect(403);
    const list = await http()
      .get('/api/v1/platform/support')
      .set(bearer(platform))
      .expect(200);
    expect(list.body.data[0]).toMatchObject({ status: 'expired' });

    const again = (await ask(store[0].id).expect(201)).body.data.id as string;
    await owner(`${again}/approve`, { password: OWNER_PASSWORD }).expect(200);
    await read(again, 'overview').expect(200);
    await owner(`${again}/revoke`).expect(200);
    await read(again, 'overview').expect(403);
  });

  it('does not bring a grant back after a suspension', async () => {
    const id = (await ask(store[0].id).expect(201)).body.data.id as string;
    await owner(`${id}/approve`, { password: OWNER_PASSWORD }).expect(200);
    const stores = app.get(PlatformStoresService);
    const admin = (
      await rows('SELECT id FROM platform_admins WHERE email = $1', [emails[0]])
    )[0].id as string;
    const next = (ahead: bigint) =>
      generateTotpCode(secrets[0], currentTotpStep() + ahead);
    await stores.setActive(admin, store[0].id, false, 'deneme', next(1n));
    // A later step than the one just used.
    const used = currentTotpStep() + 1n;
    while (currentTotpStep() < used) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    await stores.setActive(admin, store[0].id, true, 'bitti', next(1n));
    await read(id, 'overview').expect(403);
  }, 90_000);

  it('never writes over a suspension that lands while asking', async () => {
    const memberships = app.get(MembershipsRepository);
    const spy = vi
      .spyOn(memberships, 'ownerEmails')
      .mockImplementationOnce(async () => {
        await rows('UPDATE tenants SET is_active = false WHERE id = $1', [
          store[0].id,
        ]);
        return [];
      });
    try {
      await ask(store[0].id).expect(409);
      const [row] = await rows('SELECT is_active FROM tenants WHERE id = $1', [
        store[0].id,
      ]);
      expect(row.is_active).toBe(false);
    } finally {
      spy.mockRestore();
      await rows('UPDATE tenants SET is_active = true WHERE id = $1', [
        store[0].id,
      ]);
    }
  });

  it('records a refused approval in the store audit log', async () => {
    const id = (await ask(store[0].id).expect(201)).body.data.id as string;
    await owner(`${id}/approve`, { password: 'yanlis-parola' }).expect(403);
    const audit = await rows(
      "SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND entity_id = $2 AND after->>'approvalRefused' = 'true'",
      [store[0].id, id],
    );
    expect(audit).toHaveLength(1);
    await owner(`${id}/reject`).expect(200);
  });

  it('lets the owner reject, lapses unanswered requests, and asks 2FA when on', async () => {
    const refused = (await ask(store[1].id).expect(201)).body.data.id as string;
    await owner(`${refused}/reject`, {}, 1).expect(200);
    await read(refused, 'overview').expect(403);
    await owner(`${refused}/approve`, { password: OWNER_PASSWORD }, 1).expect(
      409,
    );

    const late = (await ask(store[1].id).expect(201)).body.data.id as string;
    await rows(
      "UPDATE support_access_grants SET created_at = now() - interval '25 hours' WHERE id = $1",
      [late],
    );
    await owner(`${late}/approve`, { password: OWNER_PASSWORD }, 1).expect(409);

    const guarded = (await ask(store[1].id).expect(201)).body.data.id as string;
    await rows(
      "UPDATE users SET totp_enabled = true, totp_secret_encrypted = 'test-only' WHERE email = $1",
      [`${slugs[1]}@test.local`],
    );
    const res = await owner(
      `${guarded}/approve`,
      { password: OWNER_PASSWORD },
      1,
    ).expect(403);
    expect(res.body.error.code).toBe('TWO_FACTOR_CODE_REQUIRED');
    await read(guarded, 'overview').expect(403);
  });

  it('is closed to members who are not the owner', async () => {
    await rows('DELETE FROM user_roles WHERE tenant_id = $1', [store[1].id]);
    await http()
      .get('/api/v1/support-access')
      .set(bearer(store[1].token))
      .expect(403);
    await owner(`${randomUUID()}/revoke`, {}, 1).expect(403);
  });
});
