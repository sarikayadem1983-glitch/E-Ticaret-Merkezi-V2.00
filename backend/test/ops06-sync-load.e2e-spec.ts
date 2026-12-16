import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

/**
 * OPS-06: one whole order-pull job (queue, rate limiter, page reads, import)
 * against a local fake marketplace. CI runs a small size; to measure, set
 * LOAD_N=5000 (the number of packages).
 */
const TOTAL = Number(process.env.LOAD_N ?? 120);
const PAGE = 50;

describe('Order sync job under load (e2e, OPS-06)', () => {
  let app: INestApplication<App>;
  let server: Server;
  let pages = 0;
  const run = randomUUID().slice(0, 8);
  const slug = `ops06s-${run}`;
  const barcode = `LOAD-${run}`;
  const saved: Record<string, string | undefined> = {};
  let token: string;
  let base: string;

  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const pkg = (n: number) => ({
    id: 1_000_000 + n,
    orderNumber: `${run}-${n}`,
    shipmentPackageStatus: 'Created',
    orderDate: Date.now() - 3_600_000,
    currencyCode: 'TRY',
    grossAmount: 100,
    totalPrice: 100,
    lines: [{ id: n + 1, quantity: 1, amount: 100, price: 100, barcode }],
  });

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fake');
      const page = Number(url.searchParams.get('page') ?? 0);
      pages += 1;
      const from = page * PAGE;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          totalPages: Math.ceil(TOTAL / PAGE),
          content: Array.from(
            { length: Math.max(0, Math.min(PAGE, TOTAL - from)) },
            (_, i) => pkg(from + i),
          ),
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const env = {
      CHANNEL_KEKS: `e2el:${randomBytes(32).toString('base64')}`,
      CHANNEL_KEK_ACTIVE: 'e2el',
      TRENDYOL_API_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      SYNC_LIVE_CALLS: 'true',
    };
    for (const [key, value] of Object.entries(env)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createTestApp();
    token = (
      await registerOwner(app, {
        tenantName: slug,
        tenantSlug: slug,
        name: 'Sahip',
        email: `${slug}@test.local`,
        password: 'Correct-Horse-9',
      })
    ).body.data.accessToken as string;
    const tax = '0123456789'
      .split('')
      .map((d) => `555666777${d}`)
      .find(isValidVkn)!;
    const companyId = (
      await http()
        .post('/api/v1/companies')
        .set(auth())
        .send({
          legalName: `Firma ${run}`,
          taxNumber: tax,
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 1',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id;
    const accountId = (
      await http()
        .post(`/api/v1/companies/${companyId}/channel-accounts`)
        .set(auth())
        .send({
          channel: 'trendyol',
          name: 'TY',
          credentials: {
            supplierId: '12345',
            apiKey: randomUUID(),
            apiSecret: randomUUID(),
          },
        })
        .expect(201)
    ).body.data.id;
    base = `/api/v1/companies/${companyId}/channel-accounts/${accountId}`;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((r) => server.close(r));
    await purgeTenants([slug]);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it(`imports ${TOTAL} packages in one job`, async () => {
    const started = Date.now();
    await http()
      .post(`${base}/trendyol/orders-pull`)
      .set(auth())
      .send({ days: 1 })
      .expect(202);
    let job: { status: string; stats: Record<string, number> } | undefined;
    while (!job || !['succeeded', 'failed'].includes(job.status)) {
      await new Promise((r) => setTimeout(r, 500));
      job = (await http().get(`${base}/sync-jobs`).set(auth()).expect(200)).body
        .data[0];
    }
    const seconds = (Date.now() - started) / 1000;
    console.log(
      `OPS-06 sync: ${TOTAL} packages, ${pages} pages, ${seconds.toFixed(1)} s, ${Math.round(TOTAL / seconds)}/s ${JSON.stringify(job.stats)}`,
    );
    expect(job.status).toBe('succeeded');
    expect(pages).toBe(Math.ceil(TOTAL / PAGE));
    const orders = await http()
      .get('/api/v1/orders')
      .set(auth())
      .query({ search: `${run}-${TOTAL - 1}` })
      .expect(200);
    expect(orders.body.data).toHaveLength(1);
  }, 900_000);
});
