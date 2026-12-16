import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
const H = 'urun_adi;sku;barkod;kdv_orani;liste_fiyati;para_birimi';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

describe('Queued product import (e2e, IMP-02)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`impj-a-${run}`, `impj-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let companyA: string;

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
  const start = (csv: string, token = tokenA, companyId = companyA) =>
    http()
      .post('/api/v1/imports/products/jobs')
      .set(bearer(token))
      .send({ companyId, csv });
  const waitDone = async (id: string) => {
    for (let i = 0; i < 240; i++) {
      const res = await http()
        .get(`/api/v1/imports/products/jobs/${id}`)
        .set(bearer(tokenA))
        .expect(200);
      if (['succeeded', 'failed'].includes(res.body.data.status))
        return res.body.data;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('import did not finish');
  };

  beforeAll(async () => {
    app = await createTestApp();
    tokenA = await register(slugs[0]);
    tokenB = await register(slugs[1]);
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
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('queues a file above the synchronous limits and imports it in the background', async () => {
    // 1.200 rows / 600 products: over IMP-01's 1.000 rows and its 100 KB body limit.
    const lines = [H];
    for (let i = 0; i < 600; i++) {
      const name = `Ürün ${run} ${i} ${'x'.repeat(60)}`;
      lines.push(`${name};Q-${run}-${i}-S;;20;199,90;TRY`);
      lines.push(`${name};Q-${run}-${i}-M;;20;199,90;TRY`);
    }
    const csv = lines.join('\n');
    expect(Buffer.byteLength(csv)).toBeGreaterThan(100_000);
    const res = await start(csv).expect(200);
    expect(res.body.data.report).toMatchObject({
      rows: 1200,
      products: 600,
      variants: 1200,
      errors: [],
    });
    const job = res.body.data.job;
    expect(job).toMatchObject({ status: 'queued', total: 600, processed: 0 });
    expect(job).not.toHaveProperty('csv');
    expect(job).not.toHaveProperty('runToken');

    const done = await waitDone(job.id);
    expect(done).toMatchObject({
      status: 'succeeded',
      processed: 600,
      created: 600,
      skipped: 0,
      errorCount: 0,
    });
    const total = (
      await http()
        .get('/api/v1/products')
        .query({ company_id: companyA, search: `Q-${run}` })
        .set(bearer(tokenA))
        .expect(200)
    ).body.meta.total;
    expect(total).toBe(600);

    const list = await http()
      .get('/api/v1/imports/products/jobs')
      .query({ company_id: companyA })
      .set(bearer(tokenA))
      .expect(200);
    expect(list.body.data.map((j: { id: string }) => j.id)).toContain(job.id);

    const report = await http()
      .get(`/api/v1/imports/products/jobs/${job.id}/errors`)
      .set(bearer(tokenA))
      .expect(200);
    expect(report.headers['content-type']).toContain('text/csv');
    expect(report.text).toContain('satir;kolon;hata');

    await http()
      .post(`/api/v1/imports/products/jobs/${job.id}/retry`)
      .set(bearer(tokenA))
      .expect(409);
  }, 120_000);

  it('queues nothing when a row is invalid and returns the report', async () => {
    const res = await start(`${H}\nAd;;;20;10;TRY`).expect(200);
    expect(res.body.data.job).toBeNull();
    expect(res.body.data.report.errors.length).toBeGreaterThan(0);
  });

  it('IMP-03: refuses private addresses and other tenants before any download', async () => {
    const fromUrl = (url: string, token = tokenA) =>
      http()
        .post('/api/v1/imports/products/jobs/from-url')
        .set(bearer(token))
        .send({ companyId: companyA, url });
    for (const url of [
      'http://example.com/a.csv',
      'https://127.0.0.1/a.csv',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/a.csv',
    ]) {
      const res = await fromUrl(url).expect(422);
      // A name that resolves privately answers like one that does not exist.
      expect(res.body.code ?? res.body.error?.code).toBe(
        url.includes('localhost') ? 'URL_UNREACHABLE' : 'URL_NOT_ALLOWED',
      );
    }
    await fromUrl('https://example.com/a.csv', tokenB).expect(404);
  });

  it('keeps the general body limit on other routes', async () => {
    await http()
      .post('/api/v1/imports/products')
      .set(bearer(tokenA))
      .send({ companyId: companyA, csv: 'x'.repeat(150_000) })
      .expect(413);
  });

  it('tenant isolation: another tenant sees no job and cannot import into the company', async () => {
    const res = await start(`${H}\nT;T-${run};;20;10;TRY`).expect(200);
    const id = res.body.data.job.id as string;
    await waitDone(id);
    await http()
      .get(`/api/v1/imports/products/jobs/${id}`)
      .set(bearer(tokenB))
      .expect(404);
    await http()
      .get(`/api/v1/imports/products/jobs/${id}/errors`)
      .set(bearer(tokenB))
      .expect(404);
    await http()
      .post(`/api/v1/imports/products/jobs/${id}/retry`)
      .set(bearer(tokenB))
      .expect(404);
    await start(`${H}\nT;T2-${run};;20;10;TRY`, tokenB).expect(404);
    await http()
      .get('/api/v1/imports/products/jobs')
      .query({ company_id: companyA })
      .set(bearer(tokenB))
      .expect(404);
  });
});
