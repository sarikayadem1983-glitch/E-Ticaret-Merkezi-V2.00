import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  PRISMA,
  type TenantPrismaClient,
} from './../src/database/prisma.service.js';
import { HepsiburadaOrdersSync } from './../src/hepsiburada/hepsiburada-orders.sync.js';
import { PlansService } from './../src/plans/plans.service.js';
import { ExternalRefsRepository } from './../src/sync/external-refs.repository.js';
import { emptyStats, type SyncContext } from './../src/sync/sync.types.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  purgeTenants,
  registerOwner,
} from './helpers.js';

/** Minimal stateful stand-in for the Hepsiburada OMS; nothing leaves the machine. */
const run = randomUUID().slice(0, 8);
const ORDER = `HB-${run}`;
const MULTI = `HBM-${run}`;
type Line = { id: string; pkg: string | null; status: string; order: string };
const state = {
  lines: [
    { id: `L1-${run}`, pkg: null, status: 'Open', order: ORDER },
    { id: `M1-${run}`, pkg: null, status: 'Open', order: MULTI },
    { id: `M2-${run}`, pkg: null, status: 'Open', order: MULTI },
  ] as Line[],
  shipped: new Set<string>(),
  writes: [] as { method: string; path: string; body: unknown }[],
};
const wire = (l: Line) => ({
  id: l.id,
  orderNumber: l.order,
  orderDate: '2026-12-27T10:00:00',
  sku: `HBSKU-${run}`,
  merchantSKU: `SKU-${run}`,
  name: 'Kalem',
  quantity: 2,
  unitPrice: { amount: 50, currency: 'TRY' },
  totalPrice: { amount: 100, currency: 'TRY' },
  vatRate: 20,
  status: l.status,
  packageNumber: l.pkg ?? '',
  customerName: 'Gizli Müşteri',
});

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
  req.on('end', () => {
    const url = new URL(req.url!, 'http://local');
    const path = url.pathname.replace(/\/merchantid\/[^/]+/i, '');
    const json = (body: unknown, code = 200) =>
      res.writeHead(code).end(JSON.stringify(body));
    if (req.method !== 'GET') {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      state.writes.push({ method: req.method!, path, body });
      if (path === '/packages') {
        const ids = (body!.lineItemRequests as { id: string }[]).map(
          (l) => l.id,
        );
        for (const l of state.lines)
          if (ids.includes(l.id)) Object.assign(l, { pkg: 'P1', status: 'Packaged' });
        return json({ packageNumber: 'P1', barcode: 'BC-1' }, 201);
      }
      if (path.endsWith('/unpack'))
        for (const l of state.lines)
          if (l.pkg === 'P1') Object.assign(l, { pkg: null, status: 'Open' });
      if (path.endsWith('/intransit')) state.shipped.add('P1');
      if (path.endsWith('/cancelbymerchant')) {
        const l = state.lines.find((x) => path.includes(x.id))!;
        l.status = 'CancelledByMerchant';
      }
      // Hepsiburada acknowledges with a bare, non-JSON string.
      return void res.writeHead(200).end('OK');
    }
    const first =
      (url.searchParams.get('offset') ?? url.searchParams.get('Offset')) ===
      '0';
    const page = (items: unknown[]) => json({ items: first ? items : [] });
    if (path === '/orders')
      return page(state.lines.filter((l) => l.status === 'Open').map(wire));
    if (path === '/orders/cancelled')
      return page(
        state.lines
          .filter((l) => l.status.startsWith('Cancel'))
          .map((l) => ({ orderNumber: l.order })),
      );
    if (path.startsWith('/orders/ordernumber/')) {
      const no = path.split('/').pop();
      const items = state.lines.filter((l) => l.order === no).map(wire);
      return items.length ? json({ orderNumber: no, items }) : json('', 404);
    }
    if (path === '/packages') {
      const lines = state.lines.filter(
        (l) => l.pkg === 'P1' && !state.shipped.has('P1'),
      );
      return json(
        first && lines.length
          ? [
              {
                packageNumber: 'P1',
                barcode: 'BC-1',
                cargoCompany: 'HepsiJet',
                items: lines.map((l) => {
                  const w = wire(l);
                  return {
                    lineItemId: w.id,
                    orderNumber: w.orderNumber,
                    orderDate: w.orderDate,
                    hbSku: w.sku,
                    merchantSku: w.merchantSKU,
                    productName: w.name,
                    quantity: w.quantity,
                    price: w.unitPrice,
                    totalPrice: w.totalPrice,
                    vatRate: w.vatRate,
                  };
                }),
              },
            ]
          : [],
      );
    }
    if (path === '/packages/shipped')
      return page(
        [...state.shipped].map((p) => ({ PackageNumber: p, OrderNumber: ORDER })),
      );
    if (path.startsWith('/packages/') && path.endsWith('livered')) return page([]);
    if (path.startsWith('/claims/'))
      return json(first ? [{ number: '1234', claimDate: '2026-12-27' }] : []);
    return json('', 404);
  });
});

describe('Hepsiburada orders, writes and claims (e2e, INT-HB-03)', () => {
  let app: INestApplication<App>;
  const slug = `hb03-${run}`;
  const saved: Record<string, string | undefined> = {};
  const credentials = {
    merchantId: randomUUID(),
    username: 'hb-user',
    password: randomUUID(),
    userAgent: 'hb-e2e',
  };
  let token: string;
  let tenantId: string;
  let companyId: string;
  let accountId: string;
  let variantId: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const get = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1/${path}`).set(auth());
  const post = (path: string, body?: object) => {
    const r = request(app.getHttpServer()).post(`/api/v1/${path}`).set(auth());
    return body ? r.send(body) : r;
  };
  const byNo = async (no: string) =>
    (await get(`orders?search=${no}`).expect(200)).body.data[0] as {
      id: string;
      status: string;
    };
  const detail = async (no: string) =>
    (await get(`orders/${(await byNo(no)).id}`).expect(200)).body.data;
  const stock = async () =>
    (await get(`stock-levels?variant_id=${variantId}`).expect(200)).body
      .data[0] as { onHand: number; reserved: number };

  const pull = () =>
    TenantContext.run(tenantId, async () => {
      const prisma = app.get<TenantPrismaClient>(PRISMA);
      const refs = app.get(ExternalRefsRepository);
      const job = await prisma.syncJob.create({
        data: {
          tenantId,
          companyId,
          channelAccountId: accountId,
          kind: 'hepsiburada.orders.pull',
          idempotencyKey: randomUUID(),
        },
        select: { id: true },
      });
      const ctx = {
        companyId,
        channelAccountId: accountId,
        channel: 'hepsiburada',
        syncJobId: job.id,
        credentials,
        liveCallsAllowed: true,
        stats: emptyStats(),
        takeRate: () => Promise.resolve(),
        claim: (c: object, tx: never) =>
          refs.claim(
            { ...c, channelAccountId: accountId, syncJobId: job.id } as never,
            tx,
          ),
        linkLocal: (refId: string, localId: string, tx: never) =>
          refs.linkLocal(accountId, refId, localId, tx),
      } as unknown as SyncContext;
      await app.get(HepsiburadaOrdersSync).run(ctx, 3);
      return ctx.stats;
    });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');
    const local = `http://127.0.0.1:${addr.port}`;
    const env = {
      CHANNEL_KEKS: `e2eh:${randomBytes(32).toString('base64')}`,
      CHANNEL_KEK_ACTIVE: 'e2eh',
      HEPSIBURADA_OMS_BASE: local,
      HEPSIBURADA_API_BASE: local,
      HEPSIBURADA_CATALOG_BASE: local,
      // Only this suite's Hepsiburada stand-in can be reached.
      SYNC_LIVE_CALLS: 'true',
      SYNC_RATE_HEPSIBURADA: '100:100',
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
    ({ tid: tenantId } = claims(token));
    await TenantContext.run(tenantId, () =>
      app.get(PlansService).setModule('hepsiburada', 'active', 'e2e'),
    );
    const prefix = String(Date.now() % 1e9).padStart(9, '0');
    companyId = (
      await post('companies', {
        legalName: `Firma ${run}`,
        taxNumber: '0123456789'
          .split('')
          .map((d) => prefix + d)
          .find(isValidVkn)!,
        taxOffice: 'Kadıköy',
        addressLine: 'Moda Cad. No: 1',
        district: 'Kadıköy',
        city: 'İstanbul',
      }).expect(201)
    ).body.data.id;
    accountId = (
      await post(`companies/${companyId}/channel-accounts`, {
        channel: 'hepsiburada',
        name: 'HB',
        credentials,
      }).expect(201)
    ).body.data.id;
    variantId = (
      await post('products', {
        companyId,
        name: `Kalem ${run}`,
        variants: [{ sku: `SKU-${run}` }],
      }).expect(201)
    ).body.data.variants[0].id;
    const warehouseId = (
      await post('warehouses', {
        companyId,
        name: 'Ana',
        isDefault: true,
      }).expect(201)
    ).body.data.id as string;
    await post('stock-movements', {
      warehouseId,
      variantId,
      quantity: 20,
      reason: 'opening',
    }).expect(201);
    await TenantContext.run(tenantId, async () => {
      const refs = app.get(ExternalRefsRepository);
      const job = await app.get<TenantPrismaClient>(PRISMA).syncJob.create({
        data: {
          tenantId,
          companyId,
          channelAccountId: accountId,
          kind: 'hepsiburada.listings.pull',
          idempotencyKey: randomUUID(),
        },
        select: { id: true },
      });
      const ref = await refs.claim({
        channelAccountId: accountId,
        entityType: 'variant',
        externalId: `HBSKU-${run}`,
        externalUpdatedAt: null,
        payloadHash: 'a'.repeat(64),
        syncJobId: job.id,
      });
      await refs.linkLocal(accountId, ref.refId, variantId);
    });
  });

  afterAll(async () => {
    await app?.close();
    server.close();
    await purgeTenants([slug]);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('imports flat order lines as orders, reserves stock and is idempotent', async () => {
    await pull();
    const order = await detail(ORDER);
    expect(order).toMatchObject({ status: 'created', channel: 'hepsiburada' });
    // No zone in the marketplace date: Turkey time.
    expect(new Date(order.orderedAt).toISOString()).toBe(
      '2026-12-27T07:00:00.000Z',
    );
    expect((await detail(MULTI)).items).toHaveLength(2);
    expect(JSON.stringify(order)).not.toContain('Gizli');
    expect(await stock()).toMatchObject({ onHand: 20, reserved: 6 });
    await pull();
    expect(await stock()).toMatchObject({ onHand: 20, reserved: 6 });
  });

  it('packages, unpacks without a body, repackages state and ships', async () => {
    const { id } = await byNo(ORDER);
    const packed = await post(`orders/${id}/hepsiburada/package`, {
      deci: 2,
    }).expect(200);
    expect(packed.body.data).toEqual({ packageNumber: 'P1', barcode: 'BC-1' });
    expect(state.writes.at(-1)).toMatchObject({
      method: 'POST',
      path: '/packages',
      body: { lineItemRequests: [{ id: `L1-${run}`, quantity: 2 }], deci: 2 },
    });
    // The local status follows the next pull only.
    expect((await byNo(ORDER)).status).toBe('created');
    await pull();
    expect(await detail(ORDER)).toMatchObject({
      status: 'picking',
      trackingNo: 'BC-1',
      cargoProvider: 'HepsiJet',
    });

    // The panel sends no body here; the plain-text answer is a success.
    await post(`orders/${id}/hepsiburada/unpack`).expect(200);
    expect(state.lines[0].pkg).toBeNull();
    const notPacked = await post(`orders/${id}/hepsiburada/ship`, {
      trackingNumber: 'T1',
    }).expect(422);
    expect(notPacked.body.error?.code ?? notPacked.body.code).toBe(
      'HB_NOT_PACKAGED',
    );

    Object.assign(state.lines[0], { pkg: 'P1', status: 'Packaged' });
    await post(`orders/${id}/hepsiburada/ship`, {
      trackingNumber: 'T1',
    }).expect(200);
    await pull();
    // Shipped: reservation of this order (2) is consumed; tracking is kept.
    expect(await detail(ORDER)).toMatchObject({
      status: 'shipped',
      trackingNo: 'BC-1',
    });
    expect(await stock()).toMatchObject({ onHand: 18, reserved: 4 });
  });

  it('cancels line by line and cancels the order once every line is cancelled', async () => {
    const order = await detail(MULTI);
    const cancel = (itemId: string) =>
      post(`orders/${order.id}/hepsiburada/cancel`, { itemId, reasonId: 83 });
    await cancel(randomUUID()).expect(404);
    await cancel(order.items[0].id).expect(200);
    await pull();
    expect((await byNo(MULTI)).status).toBe('created');
    await cancel(order.items[1].id).expect(200);
    await pull();
    expect((await byNo(MULTI)).status).toBe('cancelled');
    expect(await stock()).toMatchObject({ onHand: 18, reserved: 0 });
  });

  it('lists and decides waiting claims', async () => {
    const base = `companies/${companyId}/channel-accounts/${accountId}/hepsiburada/claims`;
    const list = await get(`${base}/waiting`).expect(200);
    expect(list.body.data).toMatchObject([{ claimNumber: '1234' }]);
    await post(`${base}/1234/accept`, { finalizedWith: 'Refund' }).expect(200);
    expect(state.writes.at(-1)).toMatchObject({
      path: '/claims/number/1234/accept',
      body: { FinalizedWith: 'Refund' },
    });
  });
});
