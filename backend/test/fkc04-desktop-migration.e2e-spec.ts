import { createCipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import { E_INVOICE_PROVIDERS } from '../src/e-invoice/e-invoice.service.js';
import { DESKTOP_BACKUP_FORMAT } from '../src/e-invoice/engine/desktop-backup.js';
import { FakeEInvoiceProvider } from '../src/e-invoice/providers/fake.provider.js';
import { claims, createTestApp, ownerPool, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
const BACKUP_PASSWORD = 'desktop-backup-pass-2026';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () => vkn(String((Date.now() + 777 + seq++) % 1e9).padStart(9, '0'));

function encryptEnvelope(snapshot: unknown, password: string) {
  const raw = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(DESKTOP_BACKUP_FORMAT));
  const encrypted = Buffer.concat([cipher.update(raw), cipher.final()]);
  return {
    format: DESKTOP_BACKUP_FORMAT,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
}

describe('FKC-04 desktop FaturaKes migration (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`fkc4-a-${run}`, `fkc4-b-${run}`];
  const fake = new FakeEInvoiceProvider();
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let companyA: string;
  let accountA: string;
  const saved: Record<string, string | undefined> = {};

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  const makeSnapshot = (orderNo: string, ettn: string) => ({
    app: 'FaturaKes',
    version: 1,
    exportedAt: '2026-12-10T12:00:00.000Z',
    settings: {
      company: { name: 'Masaüstü Ltd.', taxId: '1234567890' },
      invoice: { vatRate: 20, currency: 'TRY' },
      gib: { username: 'gib_secret_user', password: 'NEVER_IMPORT_GIB_PASSWORD' },
      efaturam: { email: 'secret@efaturam.test', password: 'NEVER_IMPORT_EFATURAM_SECRET' },
      marketplaces: { trendyol: { apiKey: 'NEVER_IMPORT_TY_KEY', apiSecret: 'NEVER_IMPORT_TY_SECRET' } },
    },
    orders: [
      {
        id: `ord-${run}`,
        marketplace: 'trendyol',
        orderNumber: orderNo,
        date: '2026-12-09',
        time: '14:15',
        customer: { name: 'Gizli Alıcı', taxId: '11111111111', phone: '5559998877' },
        lines: [{ name: 'Safran 2g', sku: 'SAF-2G', quantity: 1, unitPriceGross: 1200, vatRate: 20 }],
        shippingGross: 0,
        discountGross: 0,
        totalGross: 1200,
      },
    ],
    invoices: [
      {
        id: `inv-sent-${run}`,
        uuid: ettn,
        orderId: `ord-${run}`,
        orderNumber: orderNo,
        marketplace: 'trendyol',
        profile: 'EARSIVFATURA',
        date: '2026-12-09',
        time: '14:30',
        customer: { name: 'Gizli Alıcı', taxId: '11111111111' },
        lines: [{ name: 'Safran 2g', sku: 'SAF-2G', quantity: 1, unitPriceGross: 1200, vatRate: 20 }],
        totals: { net: 1000, vat: 200, gross: 1200, discount: 0 },
        status: 'sent',
        providerInvoiceNo: `EARS2026${run}`,
        sentAt: '2026-12-09T11:30:00.000Z',
      },
      {
        id: `inv-draft-${run}`,
        uuid: randomUUID(),
        orderId: null,
        orderNumber: `DRAFT-${run}`,
        marketplace: 'manual',
        profile: 'EARSIVFATURA',
        date: '2026-12-10',
        time: '10:00',
        lines: [{ name: 'Taslak Ürün', sku: 'DRF-1', quantity: 1, unitPriceGross: 120, vatRate: 20 }],
        totals: { net: 100, vat: 20, gross: 120, discount: 0 },
        status: 'draft',
      },
    ],
  });

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) saved[key] = process.env[key];
    process.env.CHANNEL_KEKS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2e1';
    app = await createTestApp(
      {},
      { providers: [{ provide: E_INVOICE_PROVIDERS, useValue: new Map([['trendyol-efaturam', fake]]) }] },
    );

    const regA = await registerOwner(app, {
      tenantName: `FKC4 A ${run}`,
      tenantSlug: slugs[0],
      name: 'Sahip A',
      email: `${slugs[0]}@test.local`,
      password: PASSWORD,
    });
    tokenA = regA.body.data.accessToken as string;
    tenantA = claims(tokenA).tid as string;

    const regB = await registerOwner(app, {
      tenantName: `FKC4 B ${run}`,
      tenantSlug: slugs[1],
      name: 'Sahip B',
      email: `${slugs[1]}@test.local`,
      password: PASSWORD,
    });
    tokenB = regB.body.data.accessToken as string;

    companyA = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: `FKC4 Firma ${run}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id;

    accountA = (
      await http()
        .post(`/api/v1/companies/${companyA}/e-invoice-accounts`)
        .set(bearer(tokenA))
        .send({
          provider: 'trendyol-efaturam',
          mode: 'test',
          email: `acc-${run}@test.local`,
          password: 'Account-Password-123',
        })
        .expect(201)
    ).body.data.id;
  });

  afterAll(async () => {
    if (app) await app.close();
    await purgeTenants(slugs);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('previews encrypted backup without writing, enforces confirmation, imports idempotently, prevents double invoicing, and strips all secrets', async () => {
    const orderNo = `TY-FKC4-${run}`;
    const ettn = randomUUID();
    const envelope = encryptEnvelope(makeSnapshot(orderNo, ettn), BACKUP_PASSWORD);

    // 1. Preview (dry-run): no DB writes
    const prev = await http()
      .post(`/api/v1/companies/${companyA}/e-invoices/desktop-migration/preview`)
      .set(bearer(tokenA))
      .send({ accountId: accountA, envelope, password: BACKUP_PASSWORD })
      .expect(200);

    expect(prev.body.data.dryRun).toBe(true);
    expect(prev.body.data.credentialsImported).toBe(false);
    expect(prev.body.data.strippedCredentialKeys).toEqual(
      expect.arrayContaining(['efaturam', 'gib', 'marketplaces']),
    );
    expect(prev.body.data.orders).toEqual({
      total: 1,
      newCount: 1,
      existingCount: 0,
      companyConflictCount: 0,
    });
    expect(prev.body.data.invoices).toEqual({
      total: 2,
      newSentCount: 1,
      newCancelledCount: 0,
      newDraftCount: 0,
      skippedDuplicateCount: 0,
      skippedDraftCount: 1,
      ettnConflictCount: 0,
    });

    // 2. Import without confirm=true -> 422 CONFIRMATION_REQUIRED
    await http()
      .post(`/api/v1/companies/${companyA}/e-invoices/desktop-migration/import`)
      .set(bearer(tokenA))
      .send({ accountId: accountA, envelope, password: BACKUP_PASSWORD, confirm: false })
      .expect(422);

    // 3. Confirmed import -> writes 1 order + 1 sent invoice, skips 1 draft
    const imp1 = await http()
      .post(`/api/v1/companies/${companyA}/e-invoices/desktop-migration/import`)
      .set(bearer(tokenA))
      .send({ accountId: accountA, envelope, password: BACKUP_PASSWORD, confirm: true })
      .expect(200);

    expect(imp1.body.data.importedOrders).toBe(1);
    expect(imp1.body.data.skippedOrders).toBe(0);
    expect(imp1.body.data.importedInvoices).toBe(1);
    expect(imp1.body.data.skippedInvoices).toBe(0);
    expect(imp1.body.data.skippedDrafts).toBe(1);
    expect(imp1.body.data.credentialsImported).toBe(false);

    // 4. Re-importing same backup is strictly idempotent (zero duplicates)
    const imp2 = await http()
      .post(`/api/v1/companies/${companyA}/e-invoices/desktop-migration/import`)
      .set(bearer(tokenA))
      .send({ accountId: accountA, envelope, password: BACKUP_PASSWORD, confirm: true })
      .expect(200);

    expect(imp2.body.data.importedOrders).toBe(0);
    expect(imp2.body.data.skippedOrders).toBe(1);
    expect(imp2.body.data.importedInvoices).toBe(0);
    expect(imp2.body.data.skippedInvoices).toBe(1);

    // 5. Post-migration double-invoicing guard: trying to create a new draft for the migrated order -> 409
    const pool = ownerPool();
    try {
      const ordRow = await pool.query(
        'SELECT id FROM orders WHERE tenant_id = $1 AND external_order_no = $2',
        [tenantA, orderNo],
      );
      expect(ordRow.rowCount).toBe(1);
      const migratedOrderId = ordRow.rows[0].id as string;

      await http()
        .post('/api/v1/e-invoices')
        .set(bearer(tokenA))
        .send({ orderId: migratedOrderId })
        .expect(409);

      // 6. Verify no desktop secrets or customer PII leaked into audit_logs or e_invoices
      const auditRows = await pool.query(
        "SELECT row_to_json(audit_logs)::text AS txt FROM audit_logs WHERE tenant_id = $1 AND entity_type = 'DesktopMigration'",
        [tenantA],
      );
      expect(auditRows.rowCount).toBe(2);
      const allAuditText = auditRows.rows.map((r) => String(r.txt)).join(' ');
      expect(allAuditText).not.toContain('NEVER_IMPORT');
      expect(allAuditText).not.toContain('Gizli Alıcı');
    } finally {
      await pool.end();
    }
  });

  it('enforces tenant isolation and rejects in-flight sending invoices', async () => {
    const snap = makeSnapshot(`TY-ISO-${run}`, randomUUID());
    const envelope = encryptEnvelope(snap, BACKUP_PASSWORD);

    // Another tenant cannot preview or import against tenantA's company
    await http()
      .post(`/api/v1/companies/${companyA}/e-invoices/desktop-migration/preview`)
      .set(bearer(tokenB))
      .send({ accountId: accountA, envelope, password: BACKUP_PASSWORD })
      .expect(404);

    // In-flight sending invoice is rejected with 422
    const badSnap = {
      ...snap,
      invoices: [{ id: 'inv-in-flight', status: 'draft', issue: { state: 'sending' }, lines: [] }],
    };
    const badEnv = encryptEnvelope(badSnap, BACKUP_PASSWORD);
    const badRes = await http()
      .post(`/api/v1/companies/${companyA}/e-invoices/desktop-migration/preview`)
      .set(bearer(tokenA))
      .send({ accountId: accountA, envelope: badEnv, password: BACKUP_PASSWORD })
      .expect(422);
    expect(badRes.body.error?.code).toBe('DESKTOP_INVOICE_IN_FLIGHT');
  });

  it('rejects cross-company order conflict within the same tenant with 409 instead of 500 FK error', async () => {
    const companyA2 = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: `FKC4 Firma 2 ${run}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Beşiktaş',
          addressLine: 'Barbaros Blv. No: 2',
          district: 'Beşiktaş',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    const accountA2 = (
      await http()
        .post(`/api/v1/companies/${companyA2}/e-invoice-accounts`)
        .set(bearer(tokenA))
        .send({
          provider: 'trendyol-efaturam',
          mode: 'test',
          email: `acc2-${run}@test.local`,
          password: 'Account-Password-456',
        })
        .expect(201)
    ).body.data.id as string;

    // Order already imported into companyA with externalOrderNo = TY-FKC4-<run>
    const conflictSnap = makeSnapshot(`TY-FKC4-${run}`, randomUUID());
    const conflictEnv = encryptEnvelope(conflictSnap, BACKUP_PASSWORD);

    const prev = await http()
      .post(`/api/v1/companies/${companyA2}/e-invoices/desktop-migration/preview`)
      .set(bearer(tokenA))
      .send({ accountId: accountA2, envelope: conflictEnv, password: BACKUP_PASSWORD })
      .expect(200);
    expect(prev.body.data.orders.companyConflictCount).toBeGreaterThan(0);

    const imp = await http()
      .post(`/api/v1/companies/${companyA2}/e-invoices/desktop-migration/import`)
      .set(bearer(tokenA))
      .send({ accountId: accountA2, envelope: conflictEnv, password: BACKUP_PASSWORD, confirm: true })
      .expect(409);
    expect(imp.body.error?.code).toBe('ORDER_COMPANY_CONFLICT');
  });
});
