import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  PRISMA,
  type TenantPrismaClient,
} from './../src/database/prisma.service.js';
import {
  OrdersService,
  type ChannelPackage,
} from './../src/orders/orders.service.js';
import { ReservationsRepository } from './../src/inventory/inventory.repository.js';
import { ExternalRefsRepository } from './../src/sync/external-refs.repository.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  purgeTenants,
  registerOwner,
} from './helpers.js';

/** Small by default (regression); raise for a load measurement, e.g. IMPORT_N=2000. */
const N = Number(process.env.IMPORT_N ?? 40);
/** Sync jobs of different accounts run side by side; same stock rows are shared. */
const PARALLEL = Number(process.env.IMPORT_PARALLEL ?? 8);

describe('OPS-06 marketplace order import under load (e2e)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slug = `ops06-imp-${run}`;
  let token: string;
  let tenantId: string;
  let companyId: string;
  let accountId: string;
  let syncJobId: string;
  let orders: OrdersService;
  let refs: ExternalRefsRepository;
  const variants: { id: string; barcode: string }[] = [];

  const http = () => request(app.getHttpServer());
  const bearer = () => ({ Authorization: `Bearer ${token}` });
  const asT = <T>(fn: () => Promise<T>) => TenantContext.run(tenantId, fn);

  /** Every other package lists the two products in reverse order (deadlock bait). */
  const pkg = (i: number): ChannelPackage => {
    const lines = variants.map((v, n) => ({
      externalLineId: `L-${i}-${n}`,
      barcode: v.barcode,
      sku: `S${n}`,
      name: 'Kalem',
      quantity: 1,
      unitPrice: '100.00',
      discount: '0.00',
      vatRate: '20.00',
      lineTotal: '100.00',
    }));
    return {
      companyId,
      channel: 'trendyol',
      channelAccountId: accountId,
      externalOrderNo: `8${run}/${i}`,
      status: 'created',
      currency: 'TRY',
      subtotal: '200.00',
      discountTotal: '0.00',
      channelDiscountTotal: '0.00',
      total: '200.00',
      orderedAt: new Date('2026-12-01T10:00:00Z'),
      lines: i % 2 === 0 ? lines : [...lines].reverse(),
    };
  };

  const importOne = (i: number) =>
    asT(async () =>
      orders.applyChannelPackage(pkg(i), {
        claim: (tx) =>
          refs.claim(
            {
              channelAccountId: accountId,
              entityType: 'order',
              externalId: `${run}-${i}`,
              externalUpdatedAt: null,
              payloadHash: createHash('sha256').update('v1').digest('hex'),
              syncJobId,
            },
            tx,
          ),
        link: (refId, localId, tx) =>
          refs.linkLocal(accountId, refId, localId, tx),
        variantIdsByBarcode: new Map(variants.map((v) => [v.barcode, v.id])),
        syncJobId,
      }),
    );

  const importAll = async () => {
    const results: string[] = [];
    let next = 0;
    const worker = async () => {
      while (next < N) results.push(await importOne(next++));
    };
    const started = performance.now();
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return { results, seconds: (performance.now() - started) / 1000 };
  };

  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) {
      saved[key] = process.env[key];
    }
    process.env.CHANNEL_KEKS = `e2ep:${randomBytes(32).toString('base64')}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2ep';
    app = await createTestApp();
    orders = app.get(OrdersService);
    refs = app.get(ExternalRefsRepository);
    const prisma = app.get<TenantPrismaClient>(PRISMA);
    const reg = await registerOwner(app, {
      tenantName: slug,
      tenantSlug: slug,
      name: 'Sahip',
      email: `${slug}@test.local`,
      password: 'Correct-Horse-9',
    });
    token = reg.body.data.accessToken as string;
    ({ tid: tenantId } = claims(token));
    const tax = '0123456789'
      .split('')
      .map((d) => `222333444${d}`)
      .find(isValidVkn)!;
    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(bearer())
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
    accountId = (
      await http()
        .post(`/api/v1/companies/${companyId}/channel-accounts`)
        .set(bearer())
        .send({
          channel: 'trendyol',
          name: `TY ${run}`,
          credentials: {
            supplierId: '987651',
            apiKey: 'ak-ops06-abcdefgh-1111',
            apiSecret: 'as-ops06-zyxwvuts-2222',
          },
        })
        .expect(201)
    ).body.data.id;
    const warehouseId = (
      await http()
        .post('/api/v1/warehouses')
        .set(bearer())
        .send({ companyId, name: 'Ana', isDefault: true })
        .expect(201)
    ).body.data.id as string;
    for (const n of [1, 2]) {
      const barcode = `OPS06-${n}-${run}`;
      const id = (
        await http()
          .post('/api/v1/products')
          .set(bearer())
          .send({
            companyId,
            name: `Ürün ${n} ${run}`,
            variants: [{ sku: `OPS06-${n}-${run}`, barcode }],
          })
          .expect(201)
      ).body.data.variants[0].id as string;
      variants.push({ id, barcode });
      await http()
        .post('/api/v1/stock-movements')
        .set(bearer())
        .send({ warehouseId, variantId: id, quantity: N, reason: 'opening' })
        .expect(201);
    }
    syncJobId = await asT(async () => {
      const job = await prisma.syncJob.create({
        data: {
          tenantId,
          companyId,
          channelAccountId: accountId,
          kind: 'trendyol.orders.pull',
          idempotencyKey: `ops06-${run}`,
        },
        select: { id: true },
      });
      return job.id;
    });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await purgeTenants([slug]);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }, 120_000);

  it('parallel imports with crossing lines all land reserved, once', async () => {
    const first = await importAll();
    expect(first.results.filter((r) => r === 'created')).toHaveLength(N);
    const levels = (
      await http()
        .get(`/api/v1/stock-levels?variant_id=${variants[0].id}`)
        .set(bearer())
        .expect(200)
    ).body.data as { onHand: number; reserved: number }[];
    expect(levels[0]).toMatchObject({ onHand: N, reserved: N });

    const again = await importAll();
    expect(again.results.filter((r) => r === 'unchanged')).toHaveLength(N);
    process.stdout.write(
      `OPS-06 import: ${N} packages, parallel ${PARALLEL}: first ` +
        `${first.seconds.toFixed(1)}s (${(N / first.seconds).toFixed(0)}/s), ` +
        `re-run ${again.seconds.toFixed(1)}s (${(N / again.seconds).toFixed(0)}/s)\n`,
    );
  }, 600_000);

  // The order is committed before the reservation; a retry sees it as unchanged, so a
  // failure that escaped here would never be counted.
  it('a failed reservation leaves the order imported and reported unreserved', async () => {
    vi.spyOn(app.get(ReservationsRepository), 'reserve').mockRejectedValueOnce(
      new Error('Transaction API error: expired transaction'),
    );
    expect(await importOne(N)).toBe('created_unreserved');
  });
});
