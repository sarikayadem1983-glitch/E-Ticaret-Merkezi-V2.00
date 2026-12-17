import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from '../src/companies/tax-number.js';
import {
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const HEADER = 'tarih;kanal;kampanya;sku;barkod;harcama;para_birimi';
const csv = (...lines: string[]) => [HEADER, ...lines].join('\r\n');

describe('CMP-02 Ad spend import (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ads-a-${run}`, `ads-b-${run}`];
  const password = 'Correct-Horse-9';
  const sku = `ADS-${run}`;
  const barcode = `86${Date.now() % 1e10}`;
  let tokenA: string;
  let tokenB: string;
  let companyId: string;
  let variantId: string;
  let campaignId: string;

  const http = () => request(app.getHttpServer());
  const auth = (token = tokenA) => ({ Authorization: `Bearer ${token}` });
  const url = (suffix = '', company = companyId) =>
    `/api/v1/companies/${company}/ad-spend${suffix}`;
  const send = (text: string, dryRun = false, token = tokenA) =>
    http().post(url('/import')).set(auth(token)).send({ csv: text, dryRun });
  const list = async (query = '') =>
    (await http().get(url(query)).set(auth()).expect(200)).body;

  const good = () =>
    csv(
      `2026-12-01;trendyol;Reklam Kampanyası;;;100,50;TRY`,
      `2026-12-01;trendyol;;${sku};;20;`,
      `2026-12-02;trendyol;reklam kampanyası;;${barcode};5,25;`,
    );

  beforeAll(async () => {
    app = await createTestApp();
    const register = async (slug: string) =>
      (
        await registerOwner(app, {
          tenantName: slug,
          tenantSlug: slug,
          name: 'Owner',
          email: `${slug}@test.local`,
          password,
        })
      ).body.data.accessToken as string;
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);

    const head = `${String(Date.now() % 1e8).padStart(8, '0')}2`;
    const taxNumber = '0123456789'
      .split('')
      .map((d) => head + d)
      .find(isValidVkn);

    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: 'Reklam Test A.Ş.',
          taxNumber,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad.',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;

    variantId = (
      await http()
        .post('/api/v1/products')
        .set(auth())
        .send({
          companyId,
          name: 'Reklam Ürünü',
          variants: [
            {
              sku,
              barcode,
              prices: [
                { channel: 'trendyol', amount: '200.00', currency: 'TRY' },
              ],
            },
          ],
        })
        .expect(201)
    ).body.data.variants[0].id as string;

    campaignId = (
      await http()
        .post(`/api/v1/companies/${companyId}/campaigns`)
        .set(auth())
        .send({
          name: 'Reklam Kampanyası',
          channel: 'trendyol',
          discountType: 'percentage',
          discountValue: '10',
          startsAt: '2026-12-01T00:00:00.000Z',
          endsAt: '2026-12-10T00:00:00.000Z',
          variantIds: [variantId],
        })
        .expect(201)
    ).body.data.id as string;
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('rejects unauthenticated requests', async () => {
    await http().get(url()).expect(401);
    await http().post(url('/import')).send({ csv: good() }).expect(401);
  });

  it('dry run is the default and writes nothing', async () => {
    const res = await http()
      .post(url('/import'))
      .set(auth())
      .send({ csv: good() })
      .expect(200);
    expect(res.body.data).toMatchObject({
      dryRun: true,
      rows: 3,
      errors: [],
      created: 3,
      updated: 0,
      unchanged: 0,
    });
    expect((await list()).data).toEqual([]);
  });

  it('writes nothing when any row is invalid', async () => {
    const res = await send(
      csv(
        `2026-12-01;trendyol;;${sku};;20;`,
        `2026-12-01;trendyol;Yok Böyle;;;1;`,
        `2026-12-01;trendyol;;YOK-SKU;;1;`,
        `2026-12-01;n11;Reklam Kampanyası;;;1;`,
        `2026-12-01;trendyol;;YOK-SKU-2;${barcode};1;`,
      ),
    ).expect(200);
    expect(
      res.body.data.errors.map((e: { row: number; column: string }) => [
        e.row,
        e.column,
      ]),
    ).toEqual([
      [3, 'kampanya'],
      [4, 'sku'],
      [5, 'kampanya'],
      [6, 'sku'],
    ]);
    expect(res.body.data).toMatchObject({ created: 0, updated: 0 });
    expect((await list()).data).toEqual([]);
  });

  it('rejects two rows for the same day, channel, campaign and product', async () => {
    const res = await send(
      csv(
        `2026-12-01;trendyol;;${sku};;20;`,
        `2026-12-01;trendyol;;;${barcode};30;`,
      ),
    ).expect(200);
    expect(res.body.data.errors).toEqual([
      expect.objectContaining({ row: 3 }),
    ]);
    expect((await list()).data).toEqual([]);
  });

  it('imports and links spend to the campaign and the product', async () => {
    const res = await send(good()).expect(200);
    expect(res.body.data).toMatchObject({
      dryRun: false,
      created: 3,
      updated: 0,
      unchanged: 0,
      errors: [],
    });

    const body = await list();
    expect(body.meta.total).toBe(3);
    expect(body.meta.totals).toEqual([{ currency: 'TRY', amount: '125.75' }]);
    expect(body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          date: '2026-12-01',
          channel: 'trendyol',
          amount: '100.50',
          currency: 'TRY',
          campaign: { id: campaignId, name: 'Reklam Kampanyası' },
          variant: null,
        }),
        expect.objectContaining({
          amount: '20.00',
          campaign: null,
          variant: { id: variantId, sku, productName: 'Reklam Ürünü' },
        }),
      ]),
    );
  });

  it('re-importing the same file adds no spend', async () => {
    const res = await send(good()).expect(200);
    expect(res.body.data).toMatchObject({
      created: 0,
      updated: 0,
      unchanged: 3,
    });
    const body = await list();
    expect(body.meta.total).toBe(3);
    expect(body.meta.totals).toEqual([{ currency: 'TRY', amount: '125.75' }]);
  });

  it('a corrected amount replaces the earlier one', async () => {
    const res = await send(
      csv(`2026-12-01;trendyol;;${sku};;22,00;`),
    ).expect(200);
    expect(res.body.data).toMatchObject({
      created: 0,
      updated: 1,
      unchanged: 0,
    });
    const body = await list();
    expect(body.meta.total).toBe(3);
    expect(body.meta.totals).toEqual([{ currency: 'TRY', amount: '127.75' }]);
  });

  it('filters by date, channel and campaign, and pages', async () => {
    expect((await list('?from=2026-12-02&to=2026-12-02')).meta.total).toBe(1);
    expect((await list('?channel=n11')).meta.total).toBe(0);
    expect((await list(`?campaign_id=${campaignId}`)).meta.total).toBe(2);
    const page = await list('?page=2&per_page=2');
    expect(page.data).toHaveLength(1);
    expect(page.meta).toMatchObject({ page: 2, per_page: 2, total: 3 });
    await http().get(url('?from=2026-13-01')).set(auth()).expect(422);
  });

  it('isolates tenants', async () => {
    await http().get(url()).set(auth(tokenB)).expect(404);
    await send(good(), false, tokenB).expect(404);
    expect((await list()).meta.total).toBe(3);
  });

  it('refuses a body over the file limit', async () => {
    await send('a'.repeat(96_000)).expect(422);
  });

  it('writes an audit row for a real import', async () => {
    const pool = ownerPool();
    try {
      const { rows } = await pool.query<{ after: { created: number } }>(
        `SELECT a.after FROM audit_logs a JOIN tenants t ON t.id = a.tenant_id
         WHERE t.slug = $1 AND a.module = 'ad-spend' ORDER BY a.created_at`,
        [slugs[0]],
      );
      expect(rows.map((r) => r.after.created)).toEqual([3, 0]);
    } finally {
      await pool.end();
    }
  });
});
