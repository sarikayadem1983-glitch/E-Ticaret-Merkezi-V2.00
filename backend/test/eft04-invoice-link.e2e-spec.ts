import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  HepsiburadaInvoiceLinkSender,
  TrendyolInvoiceLinkSender,
} from '../src/e-invoice/channels/invoice-link-sender.js';
import { E_INVOICE_PROVIDERS } from '../src/e-invoice/e-invoice.service.js';
import { INVOICE_LINK_SENDERS } from '../src/e-invoice/invoice-link.service.js';
import { FakeEInvoiceProvider } from '../src/e-invoice/providers/fake.provider.js';
import { claims, createTestApp, ownerPool, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () => vkn(String((Date.now() + 999 + seq++) % 1e9).padStart(9, '0'));

describe('EFT-04 marketplace invoice link delivery (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`eft4-a-${run}`, `eft4-b-${run}`];
  const fetchCalls: Array<{ url: string; body: string }> = [];
  const saved: Record<string, string | undefined> = {};
  let tokenA: string;
  let tokenB: string;
  let tenantA: string;
  let userA: string;
  let companyA: string;
  let accountA: string;
  let tyChannelAccountId: string;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) saved[key] = process.env[key];
    process.env.CHANNEL_KEKS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2e1';

    const mockFetch: typeof fetch = async (input, init = {}) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push({ url, body: typeof init.body === 'string' ? init.body : '' });
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    };

    app = await createTestApp(
      {},
      {
        providers: [
          { provide: E_INVOICE_PROVIDERS, useValue: new Map([['trendyol-efaturam', new FakeEInvoiceProvider()]]) },
          {
            provide: INVOICE_LINK_SENDERS,
            useValue: new Map<string, TrendyolInvoiceLinkSender | HepsiburadaInvoiceLinkSender>([
              ['trendyol', new TrendyolInvoiceLinkSender({ allowLive: true, fetchImpl: mockFetch })],
              ['hepsiburada', new HepsiburadaInvoiceLinkSender({ allowLive: true, fetchImpl: mockFetch })],
            ]),
          },
        ],
      },
    );

    const regA = await registerOwner(app, {
      tenantName: `EFT4 A ${run}`,
      tenantSlug: slugs[0],
      name: 'Sahip A',
      email: `${slugs[0]}@test.local`,
      password: PASSWORD,
    });
    tokenA = regA.body.data.accessToken as string;
    const cA = claims(tokenA);
    tenantA = cA.tid as string;
    userA = cA.sub as string;

    const regB = await registerOwner(app, {
      tenantName: `EFT4 B ${run}`,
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
          legalName: `EFT4 Firma ${run}`,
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
          email: `eft4-${run}@test.local`,
          password: 'Account-Password-123',
        })
        .expect(201)
    ).body.data.id;

    tyChannelAccountId = (
      await http()
        .post(`/api/v1/companies/${companyA}/channel-accounts`)
        .set(bearer(tokenA))
        .send({
          channel: 'trendyol',
          name: `TY ${run}`,
          credentials: { supplierId: '555111', apiKey: 'ak-live-abcdefgh-1111', apiSecret: 'as-live-zyxwvuts-2222' },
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

  it('sends a sent SATIS invoice link to Trendyol, rejects draft invoices, and enforces tenant isolation', async () => {
    const sentOrderId = randomUUID();
    const sentInvoiceId = randomUUID();
    const draftOrderId = randomUUID();
    const draftInvoiceId = randomUUID();

    const pool = ownerPool();
    try {
      await pool.query(
        `INSERT INTO orders (id, tenant_id, company_id, channel, channel_account_id, external_order_no, status, currency, subtotal, discount_total, channel_discount_total, shipping_total, total, ordered_at, updated_at)
         VALUES ($1,$2,$3,'trendyol',$4,$5,'invoiced','TRY',120,0,0,0,120,NOW(),NOW()),
                ($6,$2,$3,'trendyol',$4,$7,'created','TRY',120,0,0,0,120,NOW(),NOW())`,
        [sentOrderId, tenantA, companyA, tyChannelAccountId, `TY-S-${run}`, draftOrderId, `TY-D-${run}`],
      );
      await pool.query(
        `INSERT INTO e_invoices (id, tenant_id, company_id, account_id, order_id, ettn, profile, invoice_type, kind, status, issue_state, issue_attempts, provider_invoice_id, currency, net_total, vat_total, gross_total, discount_total, lines, created_by, sent_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,'EARSIVFATURA','SATIS','earsiv','sent','sent',1,'E262026000000001','TRY',100,20,120,0,'[]'::jsonb,$7,NOW(),NOW()),
                ($8,$2,$3,$4,$9,$10,'EARSIVFATURA','SATIS','earsiv','draft',NULL,0,NULL,'TRY',100,20,120,0,'[]'::jsonb,$7,NULL,NOW())`,
        [sentInvoiceId, tenantA, companyA, accountA, sentOrderId, randomUUID(), userA, draftInvoiceId, draftOrderId, randomUUID()],
      );
    } finally {
      await pool.end();
    }

    // 1. Sent invoice succeeds and calls Trendyol seller-invoice-links
    const ok = await http()
      .post(`/api/v1/e-invoices/${sentInvoiceId}/send-link`)
      .set(bearer(tokenA))
      .send({
        invoiceLink: 'https://cdn.pazarvision.com.tr/invoices/2026-001.pdf',
        shipmentPackageId: '987654321',
      })
      .expect(200);

    expect(ok.body.data).toEqual({
      invoiceId: sentInvoiceId,
      orderId: sentOrderId,
      channel: 'trendyol',
      shipmentPackageId: '987654321',
      alreadyLinked: false,
    });
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toContain('/sellers/555111/seller-invoice-links');

    // 2. Draft invoice is rejected with 422 EINVOICE_NOT_SENT
    const draftRes = await http()
      .post(`/api/v1/e-invoices/${draftInvoiceId}/send-link`)
      .set(bearer(tokenA))
      .send({
        invoiceLink: 'https://cdn.pazarvision.com.tr/invoices/draft.pdf',
        shipmentPackageId: '987654321',
      })
      .expect(422);
    expect(draftRes.body.error?.code).toBe('EINVOICE_NOT_SENT');

    // 3. Another tenant gets 404
    await http()
      .post(`/api/v1/e-invoices/${sentInvoiceId}/send-link`)
      .set(bearer(tokenB))
      .send({
        invoiceLink: 'https://cdn.pazarvision.com.tr/invoices/2026-001.pdf',
        shipmentPackageId: '987654321',
      })
      .expect(404);
  });
});
