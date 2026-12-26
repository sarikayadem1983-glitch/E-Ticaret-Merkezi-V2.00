import { inflateRawSync } from 'node:zlib';
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { isValidVkn } from './../src/companies/tax-number.js';
import { CustomersService } from './../src/customers/customers.service.js';
import { PRISMA, type TenantPrismaClient } from './../src/database/prisma.service.js';
import { E_INVOICE_PROVIDERS, EInvoiceService, quotaPeriod } from './../src/e-invoice/e-invoice.service.js';
import { ProviderError } from './../src/e-invoice/providers/e-invoice-provider.js';
import { FakeEInvoiceProvider } from './../src/e-invoice/providers/fake.provider.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import { claims, createTestApp, ownerPool, purgeTenants, registerOwner } from './helpers.js';

/**
 * EFT-01/02 (e2e, fake integrator: no network, no real invoice).
 * Credentials encrypted at rest; one live invoice per order (DB partial unique);
 * concurrent issue → exactly one send (conditional UPDATE); unknown outcome blocks resend.
 */
const PASSWORD = 'Correct-Horse-9';
const SECRET = 'efaturam-Parola-77';
function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () => vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

/** Fake provider whose issue() waits until released, to hold two requests in flight. */
class SlowFake extends FakeEInvoiceProvider {
  gate: Promise<void> = Promise.resolve();
  override async issue(...args: Parameters<FakeEInvoiceProvider['issue']>) {
    await this.gate;
    return super.issue(...args);
  }
}

/** Text of every part of an .xlsx (deflated ZIP entries). */
function unzipText(zip: Buffer): string {
  let text = '';
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50; ) {
    const size = zip.readUInt32LE(at + 18);
    const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28);
    text += inflateRawSync(zip.subarray(start, start + size)).toString('utf8');
    at = start + size;
  }
  return text;
}

describe('e-invoice (e2e, EFT-01/02)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ein-a-${run}`, `ein-b-${run}`];
  const fake = new SlowFake();
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let companyA: string;
  let variant: string;
  let customerId: string;
  let accountId: string;
  let channelAccount: string;
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const register = async (slug: string) =>
    (
      await registerOwner(app, {
        tenantName: `Mağaza ${slug}`,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: PASSWORD,
      })
    ).body.data.accessToken as string;

  const newOrder = async (withCustomer = true) => {
    const id = (
      await http()
        .post('/api/v1/orders')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          currency: 'TRY',
          shippingTotal: '30.00',
          items: [{ variantId: variant, quantity: 2, unitPrice: '60.00' }],
        })
        .expect(201)
    ).body.data.id as string;
    if (withCustomer) {
      const pool = ownerPool();
      try {
        await pool.query('UPDATE orders SET customer_id = $1 WHERE id = $2', [customerId, id]);
      } finally {
        await pool.end();
      }
    }
    return id;
  };
  const sql = async (text: string, params: unknown[]) => {
    const pool = ownerPool();
    try {
      await pool.query(text, params);
    } finally {
      await pool.end();
    }
  };
  const draft = (orderId: string, token = tokenA) =>
    http().post('/api/v1/e-invoices').set(bearer(token)).send({ orderId });

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE', 'EINVOICE_LIVE_CANCEL', 'EINVOICE_LIVE_CREDIT_NOTE'])
      saved[key] = process.env[key];
    delete process.env.EINVOICE_LIVE_CANCEL;
    delete process.env.EINVOICE_LIVE_CREDIT_NOTE;
    process.env.CHANNEL_KEKS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2e1';
    app = await createTestApp({}, { providers: [{ provide: E_INVOICE_PROVIDERS, useValue: new Map([['trendyol-efaturam', fake]]) }] });
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
    tenantA = claims(tokenA).tid as string;
    companyA = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: `Firma ${run}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id;
    variant = (
      await http()
        .post('/api/v1/products')
        .set(bearer(tokenA))
        .send({ companyId: companyA, name: `Kulaklık ${run}`, variants: [{ sku: `E1-${run}` }] })
        .expect(201)
    ).body.data.variants[0].id;
    channelAccount = (
      await http()
        .post(`/api/v1/companies/${companyA}/channel-accounts`)
        .set(bearer(tokenA))
        .send({
          channel: 'trendyol',
          name: 'Ana',
          credentials: { supplierId: '987654', apiKey: 'ak-live-abcdefgh-1111', apiSecret: 'as-live-zyxwvuts-2222' },
        })
        .expect(201)
    ).body.data.id as string;
    // Synthetic buyer (fake data) through the real customer service: PII stays encrypted.
    const prisma = app.get<TenantPrismaClient>(PRISMA);
    const customers = app.get(CustomersService);
    customerId = await TenantContext.run(tenantA, () =>
      prisma.$transaction((tx) =>
        customers.upsertFromChannel(tx, {
          companyId: companyA,
          channel: 'trendyol',
          channelAccountId: channelAccount,
          externalCustomerId: `c-${run}`,
          city: 'Ankara',
          district: 'Çankaya',
          pii: {
            firstName: 'Ayşe',
            lastName: 'Örnek',
            email: null,
            phone: null,
            shipping: null,
            invoice: {
              fullName: 'Ayşe Örnek',
              address: 'Örnek Mah. No: 2',
              city: 'Ankara',
              district: 'Çankaya',
              postalCode: null,
              phone: null,
              company: null,
              taxNumber: '12345678901',
              taxOffice: null,
            },
          },
        }),
      ),
    );
  });

  afterAll(async () => {
    await app?.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await purgeTenants(slugs);
  });

  it('account: credentials encrypted at rest, response masked, one per provider', async () => {
    const res = await http()
      .post(`/api/v1/companies/${companyA}/e-invoice-accounts`)
      .set(bearer(tokenA))
      .send({ provider: 'trendyol-efaturam', mode: 'test', email: 'fatura@example.com', password: SECRET, prefixEarsiv: 'ARS' })
      .expect(201);
    accountId = res.body.data.id;
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(res.body.data.credentials).toEqual({ email: '••••.com', password: '••••' });

    const pool = ownerPool();
    try {
      const { rows } = await pool.query(
        'SELECT credentials_ciphertext, credentials_hint FROM e_invoice_accounts WHERE id = $1',
        [accountId],
      );
      const raw = Buffer.from(rows[0].credentials_ciphertext).toString('latin1');
      expect(raw).not.toContain(SECRET);
      expect(raw).not.toContain('fatura@example.com');
      expect(JSON.stringify(rows[0].credentials_hint)).not.toContain(SECRET);
      const audit = await pool.query('SELECT after FROM audit_logs WHERE entity_id = $1', [accountId]);
      expect(JSON.stringify(audit.rows)).not.toContain(SECRET);
    } finally {
      await pool.end();
    }

    await http()
      .post(`/api/v1/companies/${companyA}/e-invoice-accounts`)
      .set(bearer(tokenA))
      .send({ provider: 'trendyol-efaturam', mode: 'test', email: 'x@example.com', password: 'y' })
      .expect(409);
    // Another tenant cannot see or use it.
    await http().get(`/api/v1/companies/${companyA}/e-invoice-accounts`).set(bearer(tokenB)).expect(404);
  });

  it('draft: amounts from the engine; a second draft for the same order is refused (DB unique)', async () => {
    const orderId = await newOrder();
    const res = await draft(orderId).expect(201);
    expect(res.body.data).toMatchObject({
      orderId,
      status: 'draft',
      issueState: null,
      totals: { gross: '150.00', net: '125.00', vat: '25.00', discount: '0.00' },
    });
    expect((await draft(orderId)).status).toBe(409);
    await draft(orderId, tokenB).expect(404);

    // The DB itself refuses a second live invoice even past the service.
    const pool = ownerPool();
    try {
      await expect(
        pool.query(
          `INSERT INTO e_invoices (id, tenant_id, company_id, account_id, order_id, ettn, profile, net_total, vat_total, gross_total, lines, created_by, updated_at)
           SELECT gen_random_uuid(), tenant_id, company_id, account_id, order_id, gen_random_uuid(), profile, 0, 0, 0, '[]', created_by, now()
           FROM e_invoices WHERE id = $1`,
          [res.body.data.id],
        ),
      ).rejects.toThrow(/e_invoices_order_live_key/);
    } finally {
      await pool.end();
    }
  });

  it('invoice-link: refused without a sent invoice, without a token and across tenants', async () => {
    const orderId = await newOrder();
    expect((await http().get(`/api/v1/orders/${orderId}/invoice-link`)).status).toBe(401);
    const none = await http().get(`/api/v1/orders/${orderId}/invoice-link`).set(bearer(tokenA));
    expect(none.status).toBe(409);
    expect(none.body.code ?? none.body.error?.code).toBe('EINVOICE_NOT_SENT');
    await draft(orderId).expect(201);
    expect((await http().get(`/api/v1/orders/${orderId}/invoice-link`).set(bearer(tokenA))).status).toBe(409);
    expect((await http().get(`/api/v1/orders/${orderId}/invoice-link`).set(bearer(tokenB))).status).toBe(409);
  });

  it('invoice hold: a held order sends nothing and keeps its draft; it can be issued after the release', async () => {
    const orderId = await newOrder();
    const id = (await draft(orderId).expect(201)).body.data.id as string;
    await sql("UPDATE orders SET invoice_hold_at = now(), invoice_hold_note = 'Zararına satış' WHERE id = $1", [orderId]);
    const before = fake.issued.length;
    const refused = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    expect(refused.status).toBe(409);
    expect(refused.body.code ?? refused.body.error?.code).toBe('ORDER_INVOICE_HELD');
    expect(fake.issued.length).toBe(before);
    const row = (await http().get(`/api/v1/e-invoices/${id}`).set(bearer(tokenA)).expect(200)).body.data;
    expect(row).toMatchObject({ status: 'draft', issueState: null });

    // No new draft for a held order, so nothing is left over to block one after the release.
    const other = await newOrder();
    await sql("UPDATE orders SET invoice_hold_at = now(), invoice_hold_note = 'Zararına satış' WHERE id = $1", [other]);
    const noDraft = await draft(other);
    expect(noDraft.status).toBe(409);
    expect(noDraft.body.code ?? noDraft.body.error?.code).toBe('ORDER_INVOICE_HELD');
    await http().post(`/api/v1/orders/${other}/release-invoice-hold`).set(bearer(tokenA)).expect(200);
    await draft(other).expect(201);

    await http().post(`/api/v1/orders/${orderId}/release-invoice-hold`).set(bearer(tokenA)).expect(200);
    await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA)).expect(200);
    expect(fake.issued.length).toBe(before + 1);
  });

  it('invoice hold: an order whose sales invoice is out is not held by a rule', async () => {
    const out = await newOrder();
    const open = await newOrder();
    const id = (await draft(out).expect(201)).body.data.id as string;
    await sql("UPDATE e_invoices SET issue_state = 'unknown' WHERE id = $1", [id]);
    const rule = await http()
      .post('/api/v1/rules')
      .set(bearer(tokenA))
      .send({
        name: 'Hepsini durdur',
        category: 'FINANCE',
        conditions: [{ field: 'order_total', operator: '>', value: 0 }],
        actions: [{ type: 'HOLD_INVOICE' }],
      })
      .expect(201);
    try {
      await http().post('/api/v1/rules/apply').set(bearer(tokenA)).expect(200);
      const hold = async (orderId: string) =>
        (await http().get(`/api/v1/orders/${orderId}`).set(bearer(tokenA)).expect(200)).body.data.invoiceHoldNote as string | null;
      expect(await hold(open)).toBe('Hepsini durdur');
      expect(await hold(out)).toBeNull();
    } finally {
      await sql('UPDATE orders SET invoice_hold_at = NULL, invoice_hold_note = NULL WHERE company_id = $1', [companyA]);
      await sql('UPDATE e_invoices SET issue_state = NULL WHERE id = $1', [id]);
      await sql('DELETE FROM rule_engine_logs WHERE rule_id = $1', [rule.body.data.id]);
      await sql('DELETE FROM rule_engine_rules WHERE tenant_id = (SELECT tenant_id FROM companies WHERE id = $1)', [companyA]);
    }
  });

  it('concurrent issue: exactly one request sends; result written once', async () => {
    const orderId = await newOrder();
    const id = (await draft(orderId).expect(201)).body.data.id as string;
    let release!: () => void;
    fake.gate = new Promise((r) => (release = r));
    const before = fake.issued.length;
    const first = http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA)).then((r) => r);
    // Wait until the first request holds the 'sending' state.
    for (let i = 0; i < 50; i++) {
      const s = (await http().get(`/api/v1/e-invoices/${id}`).set(bearer(tokenA))).body.data.issueState;
      if (s === 'sending') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const second = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    expect(second.status).toBe(409);
    release();
    const r1 = await first;
    expect(r1.status).toBe(200);
    expect(r1.body.data).toMatchObject({ issueState: 'test', status: 'draft', issueMode: 'test', kind: 'earsiv' });
    expect(fake.issued.length - before).toBe(1);
    expect(fake.issued.at(-1)?.customer).toMatchObject({ name: 'Ayşe Örnek', taxId: '12345678901', city: 'Ankara' });
  });

  it('burst: 10 parallel drafts and 10 parallel issues for one order → one invoice, one send', async () => {
    const orderId = await newOrder();
    const drafts = await Promise.all(Array.from({ length: 10 }, () => draft(orderId)));
    const created = drafts.filter((r) => r.status === 201);
    expect(created).toHaveLength(1);
    expect(drafts.filter((r) => r.status === 409)).toHaveLength(9);
    const id = created[0].body.data.id as string;

    // Live account (fake provider: no network). A live success is final ('sent'), so of
    // 10 parallel requests exactly one sends; the rest get 409 now or after it finished.
    // (In test mode a finished 'test' result is deliberately re-issuable: not a legal invoice.)
    await sql("UPDATE e_invoice_accounts SET mode = 'live' WHERE id = $1", [accountId]);
    try {
      const before = fake.issued.length;
      const issues = await Promise.all(
        Array.from({ length: 10 }, () => http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA))),
      );
      expect(issues.filter((r) => r.status === 200)).toHaveLength(1);
      expect(issues.filter((r) => r.status === 409)).toHaveLength(9);
      expect(fake.issued.length - before).toBe(1);
      expect(issues.find((r) => r.status === 200)?.body.data).toMatchObject({ status: 'sent', issueMode: 'live' });

      const pool = ownerPool();
      try {
        const { rows } = await pool.query(
          "SELECT count(*)::int AS n, max(issue_attempts) AS attempts FROM e_invoices WHERE order_id = $1 AND status <> 'cancelled'",
          [orderId],
        );
        expect(rows[0]).toEqual({ n: 1, attempts: 1 });
      } finally {
        await pool.end();
      }
    } finally {
      await sql("UPDATE e_invoice_accounts SET mode = 'test' WHERE id = $1", [accountId]);
    }
  });

  it('ambiguous outcome → unknown: resend blocked until the user resolves it', async () => {
    const id = (await draft(await newOrder()).expect(201)).body.data.id as string;
    fake.failNext = new ProviderError('timeout', 503);
    const r = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('EINVOICE_OUTCOME_UNKNOWN');
    await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA)).expect(409);

    // A test-mode attempt can never be marked as a legal sent invoice.
    await http()
      .post(`/api/v1/e-invoices/${id}/resolve`)
      .set(bearer(tokenA))
      .send({ result: 'sent', providerInvoiceNo: 'ARS2026000000009' })
      .expect(409);
    // ...not even after the account goes live.
    await sql("UPDATE e_invoice_accounts SET mode = 'live' WHERE id = $1", [accountId]);
    await http()
      .post(`/api/v1/e-invoices/${id}/resolve`)
      .set(bearer(tokenA))
      .send({ result: 'sent', providerInvoiceNo: 'ARS2026000000009' })
      .expect(409);
    await http().post(`/api/v1/e-invoices/${id}/resolve`).set(bearer(tokenA)).send({ result: 'not_sent' }).expect(200);

    // A live attempt can, with the invoice number from the portal.
    fake.failNext = new ProviderError('timeout', 503);
    const live = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    expect(live.body.error.code).toBe('EINVOICE_OUTCOME_UNKNOWN');
    await http().post(`/api/v1/e-invoices/${id}/resolve`).set(bearer(tokenA)).send({ result: 'sent' }).expect(422);

    const resolved = await http()
      .post(`/api/v1/e-invoices/${id}/resolve`)
      .set(bearer(tokenA))
      .send({ result: 'sent', providerInvoiceNo: 'ARS2026000000009' })
      .expect(200);
    expect(resolved.body.data).toMatchObject({
      status: 'sent',
      issueState: 'sent',
      issueMode: 'live',
      providerInvoiceId: 'ARS2026000000009',
    });
    await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA)).expect(409);
    await sql("UPDATE e_invoice_accounts SET mode = 'test' WHERE id = $1", [accountId]);
  });

  it('stuck in sending (crash) → unknown after 10 min; never resent automatically', async () => {
    const id = (await draft(await newOrder()).expect(201)).body.data.id as string;
    await sql(
      "UPDATE e_invoices SET issue_state = 'sending', issue_attempts = 1, issue_started_at = now() - interval '11 minutes' WHERE id = $1",
      [id],
    );
    const before = fake.issued.length;
    await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA)).expect(409);
    expect(fake.issued.length).toBe(before);
    expect((await http().get(`/api/v1/e-invoices/${id}`).set(bearer(tokenA))).body.data.issueState).toBe('unknown');
    await http().post(`/api/v1/e-invoices/${id}/resolve`).set(bearer(tokenA)).send({ result: 'not_sent' }).expect(200);
  });

  it('FKC-05: monthly live quota: last unit taken once; rejection returns it; unknown holds it; test sends are free', async () => {
    const period = quotaPeriod(new Date());
    const usage = async () => {
      const pool = ownerPool();
      try {
        const { rows } = await pool.query(
          'SELECT consumed, used FROM e_invoice_usage WHERE tenant_id = $1 AND period = $2',
          [tenantA, period],
        );
        return rows[0] as { consumed: number; used: number } | undefined;
      } finally {
        await pool.end();
      }
    };
    const issue = (id: string) => http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    await sql("UPDATE tenants SET faturakes_plan = 'fk-trial' WHERE id = $1", [tenantA]); // 50 / month
    await sql(
      `INSERT INTO e_invoice_usage (tenant_id, period, consumed, used, updated_at) VALUES ($1, $2, 49, 0, now())
       ON CONFLICT (tenant_id, period) DO UPDATE SET consumed = 49, used = 0`,
      [tenantA, period],
    );
    try {
      // Test mode: not counted.
      const t = (await draft(await newOrder()).expect(201)).body.data.id as string;
      expect((await issue(t).expect(200)).body.data.issueState).toBe('test');
      expect(await usage()).toEqual({ consumed: 49, used: 0 });

      await sql("UPDATE e_invoice_accounts SET mode = 'live' WHERE id = $1", [accountId]);
      const a = (await draft(await newOrder()).expect(201)).body.data.id as string;
      const b = (await draft(await newOrder()).expect(201)).body.data.id as string;
      const rs = await Promise.all([issue(a), issue(b)]);
      expect(rs.map((r) => r.status).sort()).toEqual([200, 403]);
      const refused = rs.find((r) => r.status === 403)!;
      expect(refused.body.error.code).toBe('PLAN_LIMIT_REACHED');
      expect(refused.body.error.details[0]).toMatchObject({ resource: 'monthlyInvoices', limit: 50 });
      expect(await usage()).toEqual({ consumed: 50, used: 1 });
      const loser = rs[0].status === 403 ? a : b;
      expect((await http().get(`/api/v1/e-invoices/${loser}`).set(bearer(tokenA))).body.data).toMatchObject({
        status: 'draft',
        issueState: null,
      });

      // Definite rejection returns the unit.
      await sql('UPDATE e_invoice_usage SET consumed = 49 WHERE tenant_id = $1 AND period = $2', [tenantA, period]);
      fake.failNext = new ProviderError('prefix kullanımda', 400);
      expect((await issue(loser)).body.error.code).toBe('EINVOICE_REJECTED');
      expect(await usage()).toEqual({ consumed: 49, used: 1 });

      // Unknown outcome holds the unit until the portal check.
      fake.failNext = new ProviderError('timeout', 503);
      expect((await issue(loser)).body.error.code).toBe('EINVOICE_OUTCOME_UNKNOWN');
      expect(await usage()).toEqual({ consumed: 50, used: 1 });
      await http().post(`/api/v1/e-invoices/${loser}/resolve`).set(bearer(tokenA)).send({ result: 'not_sent' }).expect(200);
      expect(await usage()).toEqual({ consumed: 49, used: 1 });
      const pool = ownerPool();
      try {
        const { rows } = await pool.query('SELECT quota_period FROM e_invoices WHERE id = ANY($1)', [[a, b]]);
        expect(rows.map((r) => r.quota_period).sort()).toEqual([period, null].sort());
      } finally {
        await pool.end();
      }
    } finally {
      await sql("UPDATE e_invoice_accounts SET mode = 'test' WHERE id = $1", [accountId]);
      await sql('UPDATE tenants SET faturakes_plan = NULL WHERE id = $1', [tenantA]);
    }
  });

  it('R-36: a mode change during issue sends nothing and keeps the quota right; a late "sent" is counted', async () => {
    const usage = async (period: string) => {
      const pool = ownerPool();
      try {
        const { rows } = await pool.query(
          'SELECT consumed, used FROM e_invoice_usage WHERE tenant_id = $1 AND period = $2',
          [tenantA, period],
        );
        return (rows[0] ?? { consumed: 0, used: 0 }) as { consumed: number; used: number };
      } finally {
        await pool.end();
      }
    };
    const issue = (id: string) => http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    const setMode = (mode: string) =>
      sql('UPDATE e_invoice_accounts SET mode = $2 WHERE id = $1', [accountId, mode]);
    // Private on purpose; the test only needs a hook at the moment the credentials are read.
    const service = app.get(EInvoiceService) as unknown as {
      credentialsFor(accountId: string): Promise<unknown>;
    };
    const original = service.credentialsFor.bind(service);
    const now = quotaPeriod(new Date());
    try {
      for (const [from, to] of [
        ['test', 'live'],
        ['live', 'test'],
      ]) {
        await setMode(from);
        const id = (await draft(await newOrder()).expect(201)).body.data.id as string;
        const before = await usage(now);
        const sends = fake.issued.length;
        // The quota is already decided when the credentials are read.
        const spy = vi.spyOn(service, 'credentialsFor').mockImplementationOnce(async (a: string) => {
          await setMode(to);
          return original(a);
        });
        const res = await issue(id).expect(409);
        spy.mockRestore();
        expect(res.body.error.code).toBe('EINVOICE_ACCOUNT_MODE_CHANGED');
        expect(fake.issued.length).toBe(sends);
        expect(await usage(now)).toEqual(before);
        expect((await http().get(`/api/v1/e-invoices/${id}`).set(bearer(tokenA))).body.data).toMatchObject({
          status: 'draft',
          issueState: 'failed',
        });
      }

      // Changed even earlier, while the buyer is read (after the credit-note gate): also refused.
      await setMode('test');
      const early = (await draft(await newOrder()).expect(201)).body.data.id as string;
      const customers = app.get(CustomersService);
      const getCustomer = customers.get.bind(customers);
      const sendsBefore = fake.issued.length;
      const customerSpy = vi.spyOn(customers, 'get').mockImplementationOnce(async (...args) => {
        await setMode('live');
        return getCustomer(...args);
      });
      const refused = await issue(early).expect(409);
      customerSpy.mockRestore();
      expect(refused.body.error.code).toBe('EINVOICE_ACCOUNT_MODE_CHANGED');
      expect(fake.issued.length).toBe(sendsBefore);

      // A test attempt with an unknown outcome never becomes a live invoice, even if the account goes live.
      const resolveSent = (invoiceId: string) =>
        http()
          .post(`/api/v1/e-invoices/${invoiceId}/resolve`)
          .set(bearer(tokenA))
          .send({ result: 'sent', providerInvoiceNo: 'ABC2026000000002' });
      await setMode('test');
      const testTry = (await draft(await newOrder()).expect(201)).body.data.id as string;
      fake.failNext = new ProviderError('timeout', 503);
      expect((await issue(testTry)).body.error.code).toBe('EINVOICE_OUTCOME_UNKNOWN');
      await setMode('live');
      const beforeResolve = await usage(now);
      await resolveSent(testTry).expect(409);
      expect(await usage(now)).toEqual(beforeResolve);

      // A live attempt stays confirmable after the account went back to test.
      const liveTry = (await draft(await newOrder()).expect(201)).body.data.id as string;
      fake.failNext = new ProviderError('timeout', 503);
      expect((await issue(liveTry)).body.error.code).toBe('EINVOICE_OUTCOME_UNKNOWN');
      await setMode('test');
      await resolveSent(liveTry).expect(200);
      expect(await usage(now)).toEqual({ consumed: beforeResolve.consumed + 1, used: beforeResolve.used + 1 });

      // Unknown attempt without a quota month, confirmed as issued: counted in the month it was sent
      // (Istanbul time: already March).
      await setMode('live');
      const late = (await draft(await newOrder()).expect(201)).body.data.id as string;
      await sql(
        "UPDATE e_invoices SET issue_state = 'unknown', issue_attempts = 1, issue_started_at = '2026-02-28T21:30:00Z', quota_period = NULL WHERE id = $1",
        [late],
      );
      const resolve = () =>
        http()
          .post(`/api/v1/e-invoices/${late}/resolve`)
          .set(bearer(tokenA))
          .send({ result: 'sent', providerInvoiceNo: 'ABC2026000000001' });
      await resolve().expect(200);
      expect(await usage('2026-03')).toEqual({ consumed: 1, used: 1 });
      await resolve().expect(409);
      expect(await usage('2026-03')).toEqual({ consumed: 1, used: 1 });
      const pool = ownerPool();
      try {
        const { rows } = await pool.query('SELECT quota_period FROM e_invoices WHERE id = $1', [late]);
        expect(rows[0].quota_period).toBe('2026-03');
      } finally {
        await pool.end();
      }
    } finally {
      vi.restoreAllMocks();
      await setMode('test');
    }
  });

  it('FKC-02: pending orders exclude invoiced and cancelled orders; cancelling a draft frees the order', async () => {
    const pending = async (q = '') =>
      (
        await http()
          .get(`/api/v1/companies/${companyA}/e-invoices/pending-orders?per_page=100${q}`)
          .set(bearer(tokenA))
          .expect(200)
      ).body;
    const free = await newOrder();
    const drafted = await newOrder();
    const dropped = await newOrder();
    await sql("UPDATE orders SET status = 'cancelled' WHERE id = $1", [dropped]);
    const inv = (await draft(drafted).expect(201)).body.data.id as string;

    const ids = (await pending()).data.map((o: { id: string }) => o.id);
    expect(ids).toContain(free);
    expect(ids).not.toContain(drafted);
    expect(ids).not.toContain(dropped);
    expect((await pending('&status=cancelled')).data).toEqual([]);

    // Another tenant: the company is not visible.
    await http().get(`/api/v1/companies/${companyA}/e-invoices/pending-orders`).set(bearer(tokenB)).expect(404);

    const cancelled = await http().post(`/api/v1/e-invoices/${inv}/cancel-draft`).set(bearer(tokenA)).expect(200);
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled' });
    expect((await pending()).data.map((o: { id: string }) => o.id)).toContain(drafted);
    await http().post(`/api/v1/e-invoices/${inv}/cancel-draft`).set(bearer(tokenA)).expect(409);
    await http().post(`/api/v1/e-invoices/${inv}/cancel-draft`).set(bearer(tokenB)).expect(404);
    // A new draft for the same order is allowed again.
    await draft(drafted).expect(201);

    // Unresolved outcome cannot be cancelled.
    const held = (await draft(free).expect(201)).body.data.id as string;
    await sql("UPDATE e_invoices SET issue_state = 'unknown', issue_attempts = 1 WHERE id = $1", [held]);
    await http().post(`/api/v1/e-invoices/${held}/cancel-draft`).set(bearer(tokenA)).expect(409);
    await http().post(`/api/v1/e-invoices/${held}/resolve`).set(bearer(tokenA)).send({ result: 'not_sent' }).expect(200);
    await http().post(`/api/v1/e-invoices/${held}/cancel-draft`).set(bearer(tokenA)).expect(200);
  });

  it('FKC-02: invoice list filters and pages', async () => {
    const list = async (q: string) =>
      (await http().get(`/api/v1/companies/${companyA}/e-invoices?${q}`).set(bearer(tokenA)).expect(200)).body;
    const all = await list('per_page=1');
    expect(all.data).toHaveLength(1);
    expect(all.meta.total).toBeGreaterThan(1);
    const cancelled = await list('status=cancelled&per_page=100');
    expect(cancelled.data.length).toBeGreaterThan(0);
    expect(cancelled.data.every((r: { status: string }) => r.status === 'cancelled')).toBe(true);
    const tests = await list('issue_state=test&per_page=100');
    expect(tests.data.every((r: { issueState: string }) => r.issueState === 'test')).toBe(true);
    expect((await list('from=2999-01-01')).data).toEqual([]);
    await http().get(`/api/v1/companies/${companyA}/e-invoices?status=bogus`).set(bearer(tokenA)).expect(422);
  });

  it('account with unfinished invoices cannot be removed or deactivated', async () => {
    const base = `/api/v1/companies/${companyA}/e-invoice-accounts/${accountId}`;
    await http().delete(base).set(bearer(tokenA)).expect(409);
    await http().patch(base).set(bearer(tokenA)).send({ isActive: false }).expect(409);
  });

  it('placeholder TCKN refused for a company buyer', async () => {
    const id = (await draft(await newOrder()).expect(201)).body.data.id as string;
    const prisma = app.get<TenantPrismaClient>(PRISMA);
    const customers = app.get(CustomersService);
    const corp = await TenantContext.run(tenantA, () =>
      prisma.$transaction((tx) =>
        customers.upsertFromChannel(tx, {
          companyId: companyA,
          channel: 'trendyol',
          channelAccountId: channelAccount,
          externalCustomerId: `corp-${run}`,
          city: 'Ankara',
          district: 'Çankaya',
          pii: {
            firstName: null,
            lastName: null,
            email: null,
            phone: null,
            shipping: null,
            invoice: {
              fullName: null,
              address: 'Örnek Mah. No: 3',
              city: 'Ankara',
              district: 'Çankaya',
              postalCode: null,
              phone: null,
              company: 'Örnek Ltd.',
              taxNumber: null,
              taxOffice: null,
            },
          },
        }),
      ),
    );
    await sql('UPDATE orders SET customer_id = $1 WHERE id = (SELECT order_id FROM e_invoices WHERE id = $2)', [corp, id]);
    const r = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    expect(r.body.error.code).toBe('EINVOICE_INVALID');
  });

  it('definite rejection → failed and retryable; missing buyer refused before any lock', async () => {
    const id = (await draft(await newOrder()).expect(201)).body.data.id as string;
    fake.failNext = new ProviderError('prefix kullanımda', 400);
    const r = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA));
    expect(r.body.error.code).toBe('EINVOICE_REJECTED');
    const again = await http().post(`/api/v1/e-invoices/${id}/issue`).set(bearer(tokenA)).expect(200);
    expect(again.body.data.issueAttempts).toBe(2);

    const noBuyer = (await draft(await newOrder(false)).expect(201)).body.data.id as string;
    const nb = await http().post(`/api/v1/e-invoices/${noBuyer}/issue`).set(bearer(tokenA));
    expect(nb.body.error.code).toBe('EINVOICE_NO_CUSTOMER');
    expect((await http().get(`/api/v1/e-invoices/${noBuyer}`).set(bearer(tokenA))).body.data.issueState).toBeNull();
  });

  it('app role cannot delete invoices (legal record)', async () => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query("SELECT has_table_privilege('tm_app', 'e_invoices', 'DELETE') AS d");
      expect(rows[0].d).toBe(false);
    } finally {
      await pool.end();
    }
  });

  it('EFT-03: cancels sent invoice within legal window, refuses expired window, and issues credit note', async () => {
    // Switch account to live so fake provider produces status = 'sent'
    await http()
      .patch(`/api/v1/companies/${companyA}/e-invoice-accounts/${accountId}`)
      .set(bearer(tokenA))
      .send({ mode: 'live' })
      .expect(200);

    try {
      // 1. Sent invoice within 7-day window can be cancelled
      const order1 = await newOrder();
      const inv1 = (await draft(order1).expect(201)).body.data.id as string;
      // Draft cannot be cancelled via /cancel
      const draftCancel = await http()
        .post(`/api/v1/e-invoices/${inv1}/cancel`)
        .set(bearer(tokenA))
        .send({ reason: 'Hatalı sipariş' })
        .expect(409);
      expect(draftCancel.body.error.code).toBe('EINVOICE_NOT_SENT');

      await http().post(`/api/v1/e-invoices/${inv1}/issue`).set(bearer(tokenA)).expect(200);
      // Live cancel is off by default: nothing is claimed or sent.
      const off = await http()
        .post(`/api/v1/e-invoices/${inv1}/cancel`)
        .set(bearer(tokenA))
        .send({ reason: 'Müşteri siparişi iptal etti' })
        .expect(422);
      expect(off.body.error.code).toBe('EINVOICE_CANCEL_LIVE_DISABLED');
      process.env.EINVOICE_LIVE_CANCEL = 'true';
      const cancelled = await http()
        .post(`/api/v1/e-invoices/${inv1}/cancel`)
        .set(bearer(tokenA))
        .send({ reason: 'Müşteri siparişi iptal etti' })
        .expect(200);
      expect(cancelled.body.data.status).toBe('cancelled');
      expect(cancelled.body.data.cancelReason).toBe('Müşteri siparişi iptal etti');
      expect(fake.cancelled.some((c) => c.reason === 'Müşteri siparişi iptal etti')).toBe(true);

      // 2. Expired window (>7 days for e-Arşiv) refuses /cancel → create partial credit note instead
      const order2 = await newOrder();
      const inv2 = (await draft(order2).expect(201)).body.data.id as string;
      await http().post(`/api/v1/e-invoices/${inv2}/issue`).set(bearer(tokenA)).expect(200);
      await sql("UPDATE e_invoices SET sent_at = now() - interval '9 days' WHERE id = $1", [inv2]);

      const expired = await http()
        .post(`/api/v1/e-invoices/${inv2}/cancel`)
        .set(bearer(tokenA))
        .send({ reason: 'Süre dolmuş iptal' })
        .expect(409);
      expect(expired.body.error.code).toBe('EINVOICE_CANCEL_WINDOW_EXPIRED');

      // Create partial credit note (1 of 2 units on line 0)
      const cn = await http()
        .post(`/api/v1/e-invoices/${inv2}/credit-note`)
        .set(bearer(tokenA))
        .send({ items: [{ index: 0, quantity: 1 }], note: 'Kısmi iade' })
        .expect(201);
      expect(cn.body.data.invoiceType).toBe('IADE');
      expect(cn.body.data.creditNoteOfId).toBe(inv2);
      expect(cn.body.data.totals.gross).toBe('60.00');

      // Duplicate live credit note refused by DB partial unique index (409)
      const dup = await http()
        .post(`/api/v1/e-invoices/${inv2}/credit-note`)
        .set(bearer(tokenA))
        .send({})
        .expect(409);
      expect(dup.body.error.code).toBe('EINVOICE_CREDIT_NOTE_EXISTS');

      // Original invoice with active credit note cannot be cancelled even if sent_at is fresh
      await sql('UPDATE e_invoices SET sent_at = now() WHERE id = $1', [inv2]);
      const hasCn = await http()
        .post(`/api/v1/e-invoices/${inv2}/cancel`)
        .set(bearer(tokenA))
        .send({ reason: 'İade varken iptal' })
        .expect(409);
      expect(hasCn.body.error.code).toBe('EINVOICE_HAS_CREDIT_NOTE');

      // Live credit note issue is off by default.
      const cnOff = await http().post(`/api/v1/e-invoices/${cn.body.data.id}/issue`).set(bearer(tokenA)).expect(422);
      expect(cnOff.body.error.code).toBe('EINVOICE_CREDIT_NOTE_LIVE_DISABLED');
      process.env.EINVOICE_LIVE_CREDIT_NOTE = 'true';
      // Credit note itself can be issued via standard /issue flow
      const issuedCn = await http()
        .post(`/api/v1/e-invoices/${cn.body.data.id}/issue`)
        .set(bearer(tokenA))
        .expect(200);
      expect(issuedCn.body.data.status).toBe('sent');
      expect(issuedCn.body.data.invoiceType).toBe('IADE');
      // A credit note cannot itself be credited.
      const cnOfCn = await http().post(`/api/v1/e-invoices/${cn.body.data.id}/credit-note`).set(bearer(tokenA)).send({}).expect(409);
      expect(cnOfCn.body.error.code).toBe('EINVOICE_CREDIT_NOTE_NOT_ALLOWED');
      // A cancelled invoice cannot be credited.
      const cnOfCancelled = await http().post(`/api/v1/e-invoices/${inv1}/credit-note`).set(bearer(tokenA)).send({}).expect(409);
      expect(cnOfCancelled.body.error.code).toBe('EINVOICE_CREDIT_NOTE_NOT_ALLOWED');

      // Tenant B isolation -> 404
      await http()
        .post(`/api/v1/e-invoices/${inv2}/cancel`)
        .set(bearer(tokenB))
        .send({ reason: 'Başka tenant' })
        .expect(404);
      await http()
        .post(`/api/v1/e-invoices/${inv2}/credit-note`)
        .set(bearer(tokenB))
        .send({})
        .expect(404);
    } finally {
      delete process.env.EINVOICE_LIVE_CANCEL;
      delete process.env.EINVOICE_LIVE_CREDIT_NOTE;
      await http()
        .patch(`/api/v1/companies/${companyA}/e-invoice-accounts/${accountId}`)
        .set(bearer(tokenA))
        .send({ mode: 'test' })
        .expect(200);
    }
  });

  it('EFT-03: e-Fatura iptali manuel; belirsiz e-Arşiv iptali kilitli kalır ve sonucu işlenir', async () => {
    await http()
      .patch(`/api/v1/companies/${companyA}/e-invoice-accounts/${accountId}`)
      .set(bearer(tokenA))
      .send({ mode: 'live' })
      .expect(200);
    const sentInvoice = async () => {
      const inv = (await draft(await newOrder()).expect(201)).body.data.id as string;
      await http().post(`/api/v1/e-invoices/${inv}/issue`).set(bearer(tokenA)).expect(200);
      return inv;
    };
    const cancel = (id: string, reason = 'Müşteri vazgeçti', token = tokenA) =>
      http().post(`/api/v1/e-invoices/${id}/cancel`).set(bearer(token)).send({ reason });
    const resolve = (id: string, body: object, token = tokenA) =>
      http().post(`/api/v1/e-invoices/${id}/cancel/resolve`).set(bearer(token)).send(body);
    const creditNote = (id: string) =>
      http().post(`/api/v1/e-invoices/${id}/credit-note`).set(bearer(tokenA)).send({});
    // Simulates the grace period passing since the cancel claim.
    const ageClaim = (id: string) => sql("UPDATE e_invoices SET updated_at = now() - interval '10 minutes' WHERE id = $1", [id]);

    try {
      // e-Arşiv while live cancel is off: portal cancellation recorded manually.
      const man = await sentInvoice();
      expect((await cancel(man).expect(422)).body.error.code).toBe('EINVOICE_CANCEL_LIVE_DISABLED');
      expect((await resolve(man, { result: 'cancelled', reason: 'Portaldan iptal edildi' }).expect(200)).body.data.status).toBe('cancelled');
      process.env.EINVOICE_LIVE_CANCEL = 'true';

      // 1. e-Fatura: /cancel never calls the provider.
      const ef = await sentInvoice();
      await sql("UPDATE e_invoices SET kind = 'efatura' WHERE id = $1", [ef]);
      const calls = fake.cancelled.length;
      const manual = await cancel(ef).expect(422);
      expect(manual.body.error.code).toBe('EINVOICE_CANCEL_MANUAL_REQUIRED');
      expect(fake.cancelled.length).toBe(calls);
      // 5. Portal cancellation recorded; reason required.
      await resolve(ef, { result: 'cancelled' }).expect(409);
      await resolve(ef, { result: 'active' }).expect(409);
      const efDone = await resolve(ef, { result: 'cancelled', reason: 'Portalda alıcı onayıyla iptal' }).expect(200);
      expect(efDone.body.data).toMatchObject({ status: 'cancelled', cancelReason: 'Portalda alıcı onayıyla iptal' });

      // 2. e-Arşiv definite rejection (4xx): claim released, retry works.
      const rej = await sentInvoice();
      fake.failNext = new ProviderError('ret', 400);
      expect((await cancel(rej).expect(422)).body.error.code).toBe('EINVOICE_CANCEL_REJECTED');
      await resolve(rej, { result: 'cancelled' }).expect(409);
      expect((await cancel(rej).expect(200)).body.data.status).toBe('cancelled');

      // 3. e-Arşiv uncertain (5xx): claim kept, credit note blocked, resolved as cancelled.
      const unk = await sentInvoice();
      await ageClaim(unk); // an old invoice: the grace must come from the claim itself
      fake.failNext = new ProviderError('zaman aşımı', 503);
      expect((await cancel(unk).expect(409)).body.error.code).toBe('EINVOICE_CANCEL_UNCERTAIN');
      expect((await creditNote(unk).expect(409)).body.error.code).toBe('EINVOICE_CREDIT_NOTE_NOT_ALLOWED');
      await cancel(unk).expect(409);
      await resolve(unk, {}, tokenA).expect(422);
      await resolve(unk, { result: 'cancelled' }, tokenB).expect(404); // 7. tenant isolation
      // The /cancel call may still be in flight right after the claim.
      expect((await resolve(unk, { result: 'cancelled' }).expect(409)).body.error.code).toBe('EINVOICE_CANCEL_IN_PROGRESS');
      await ageClaim(unk);
      const unkDone = await resolve(unk, { result: 'cancelled' }).expect(200);
      expect(unkDone.body.data).toMatchObject({ status: 'cancelled', cancelReason: 'Müşteri vazgeçti' });
      await resolve(unk, { result: 'cancelled' }).expect(409);

      // 4. Uncertain resolved as active: invoice stays valid, credit note allowed.
      const act = await sentInvoice();
      fake.failNext = new ProviderError('ağ hatası');
      await cancel(act).expect(409);
      await ageClaim(act);
      const actDone = await resolve(act, { result: 'active' }).expect(200);
      expect(actDone.body.data).toMatchObject({ status: 'sent', cancelReason: null });
      await creditNote(act).expect(201);

      // 6. e-Fatura with a live credit note cannot be recorded as cancelled.
      const efCn = await sentInvoice();
      await sql("UPDATE e_invoices SET kind = 'efatura' WHERE id = $1", [efCn]);
      await creditNote(efCn).expect(201);
      const blocked = await resolve(efCn, { result: 'cancelled', reason: 'Portal iptali' }).expect(409);
      expect(blocked.body.error.code).toBe('EINVOICE_HAS_CREDIT_NOTE');
      const still = await http().get(`/api/v1/e-invoices/${efCn}`).set(bearer(tokenA)).expect(200);
      expect(still.body.data).toMatchObject({ status: 'sent', cancelReason: null });

      // M1: local state changes while the integrator call is in flight (claim released meanwhile).
      const race = await sentInvoice();
      const original = fake.cancel.bind(fake);
      fake.cancel = async (creds, req) => {
        await sql('UPDATE e_invoices SET cancel_reason = NULL WHERE id = $1', [race]);
        return original(creds, req);
      };
      try {
        expect((await cancel(race).expect(409)).body.error.code).toBe('EINVOICE_CANCEL_STATE_CHANGED');
      } finally {
        fake.cancel = original;
      }
      const raced = await http().get(`/api/v1/e-invoices/${race}`).set(bearer(tokenA)).expect(200);
      expect(raced.body.data).toMatchObject({ status: 'sent', cancelReason: null });

      // M2: inactive account fails before anything is claimed or sent.
      const inact = await sentInvoice();
      await sql('UPDATE e_invoice_accounts SET is_active = false WHERE id = $1', [accountId]);
      try {
        expect((await cancel(inact).expect(422)).body.error.code).toBe('EINVOICE_ACCOUNT_INACTIVE');
      } finally {
        await sql('UPDATE e_invoice_accounts SET is_active = true WHERE id = $1', [accountId]);
      }
      const inactRow = await http().get(`/api/v1/e-invoices/${inact}`).set(bearer(tokenA)).expect(200);
      expect(inactRow.body.data).toMatchObject({ status: 'sent', cancelReason: null });
    } finally {
      delete process.env.EINVOICE_LIVE_CANCEL;
      fake.failNext = null;
      await http()
        .patch(`/api/v1/companies/${companyA}/e-invoice-accounts/${accountId}`)
        .set(bearer(tokenA))
        .send({ mode: 'test' })
        .expect(200);
    }
  });

  it('EFT-05: monthly accounting export holds only that month and that store', async () => {
    const month = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 7);
    const get = (q: string, token = tokenA) =>
      http()
        .get(`/api/v1/companies/${companyA}/e-invoices/export?${q}`)
        .set(bearer(token))
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
    const listed = (
      await http()
        .get(`/api/v1/companies/${companyA}/e-invoices?status=sent&per_page=100`)
        .set(bearer(tokenA))
        .expect(200)
    ).body.data as { ettn: string }[];
    expect(listed.length).toBeGreaterThan(0);

    const res = await get(`month=${month}`).expect(200);
    expect(res.headers['content-disposition']).toContain(`faturalar-${month}.xlsx`);
    const sheet = unzipText(res.body as Buffer);
    for (const i of listed) expect(sheet).toContain(i.ettn);

    const empty = await get('month=2020-01').expect(200);
    expect(unzipText(empty.body as Buffer)).not.toContain(listed[0].ettn);
    await get(`month=${month}`, tokenB).expect(404);
    await get('month=2026-13').expect(422);
  });
});
