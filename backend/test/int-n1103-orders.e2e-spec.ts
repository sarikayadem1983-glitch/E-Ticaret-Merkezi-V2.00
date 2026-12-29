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
import { N11OrdersSync } from './../src/n11/n11-orders.sync.js';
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

/** Minimal stateful stand-in for n11 (REST + SOAP); nothing leaves the machine. */
const run = randomUUID().slice(0, 8);
const ORDER = String(200_000_000_000 + (Date.now() % 1e9));
const PRODUCT = 500_000_000 + (Date.now() % 1e8);
type Pkg = { id: string; line: number; quantity: number; status: string };
const state = {
  packages: [
    { id: `${ORDER}1`, line: 1001, quantity: 3, status: 'Created' },
  ] as Pkg[],
  writes: [] as { method: string; path: string; body: string }[],
};
// Field names follow the official GetShipmentPackages sample.
const wire = (p: Pkg) => ({
  orderNumber: ORDER,
  id: p.id,
  customerEmail: 'gizli@example.com',
  customerfullName: 'Gizli Müşteri',
  cargoSenderNumber: p.status === 'Shipped' ? 'TRK-1' : null,
  cargoTrackingNumber: p.id,
  cargoTrackingLink: '',
  cargoProviderName: 'Aras Kargo',
  lines: [
    {
      quantity: p.quantity,
      productId: PRODUCT,
      productName: 'Kalem',
      stockCode: `SKU-${run}`,
      price: 50,
      dueAmount: 45 * p.quantity,
      sellerInvoiceAmount: 48 * p.quantity,
      totalSellerDiscountPrice: 2 * p.quantity,
      totalMallDiscountPrice: 3 * p.quantity,
      orderLineId: p.line,
      orderItemLineItemStatusName: p.status,
      vatRate: 20,
      barcode: null,
    },
  ],
  lastModifiedDate: 1766830000000,
  agreedDeliveryDate: 1767000000000,
  packageHistories: [{ createdDate: 1766829600000, status: 'Created' }],
  shipmentPackageStatus: p.status,
});
const soap = (name: string, inner = '') =>
  `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Header/><SOAP-ENV:Body><ns3:${name} xmlns:ns3="http://www.n11.com/ws/schemas"><result><status>success</status></result>${inner}</ns3:${name}></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
  req.on('end', () => {
    const url = new URL(req.url!, 'http://local');
    const path = url.pathname;
    if (path === '/rest/delivery/v1/shipmentPackages') {
      const ids = url.searchParams.get('packageIds');
      const first = url.searchParams.get('page') === '0';
      const content = first
        ? state.packages.filter((p) => !ids || ids === p.id).map(wire)
        : [];
      return void res.end(
        JSON.stringify({ pageCount: 1, totalPages: 1, page: 0, size: 100, content }),
      );
    }
    state.writes.push({ method: req.method!, path, body: raw });
    if (path === '/rest/order/v1/update') {
      const { lines } = JSON.parse(raw) as { lines: { lineId: number }[] };
      for (const p of state.packages)
        if (lines.some((l) => l.lineId === p.line)) p.status = 'Picking';
      return void res.end(
        JSON.stringify({
          content: lines.map((l) => ({ ...l, status: 'SUCCESS', reasons: '' })),
        }),
      );
    }
    if (path === '/ws/claimCancelService/') {
      // n11: the rest moves to a new package, the old one turns UnSupplied.
      const p = state.packages[0];
      state.packages.push({ id: `${ORDER}2`, line: 1002, quantity: p.quantity - 1, status: 'Picking' });
      p.status = 'UnSupplied';
      return void res.end(soap('ClaimCancelPartialResponse'));
    }
    if (raw.includes('ClaimReturnListRequest'))
      return void res.end(
        soap(
          'ClaimReturnListResponse',
          '<claimReturnList><claimReturn><buyerName>Gizli</buyerName><claimReturnId>1234</claimReturnId><status>REQUESTED</status></claimReturn></claimReturnList><pagingData><currentPage>0</currentPage><pageSize>20</pageSize><totalCount>1</totalCount><pageCount>1</pageCount></pagingData>',
        ),
      );
    if (raw.includes('ClaimReturnApproveRequest'))
      return void res.end(soap('ClaimReturnApproveResponse'));
    res.writeHead(404).end();
  });
});

describe('n11 orders, writes and claims (e2e, INT-N11-03)', () => {
  let app: INestApplication<App>;
  const slug = `n1103-${run}`;
  const saved: Record<string, string | undefined> = {};
  const credentials = {
    appKey: randomUUID(),
    appSecret: randomUUID(),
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
          kind: 'n11.orders.pull',
          idempotencyKey: randomUUID(),
        },
        select: { id: true },
      });
      const ctx = {
        companyId,
        channelAccountId: accountId,
        channel: 'n11',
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
      await app.get(N11OrdersSync).run(ctx, 3);
      return ctx.stats;
    });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no port');
    const local = `http://127.0.0.1:${addr.port}`;
    const env = {
      CHANNEL_KEKS: `e2en:${randomBytes(32).toString('base64')}`,
      CHANNEL_KEK_ACTIVE: 'e2en',
      N11_API_BASE: local,
      // Only this suite's n11 stand-in can be reached.
      SYNC_LIVE_CALLS: 'true',
      SYNC_RATE_N11: '100:100',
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
      app.get(PlansService).setModule('n11', 'active', 'e2e'),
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
        channel: 'n11',
        name: 'n11',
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
          kind: 'n11.listings.pull',
          idempotencyKey: randomUUID(),
        },
        select: { id: true },
      });
      const ref = await refs.claim({
        channelAccountId: accountId,
        entityType: 'variant',
        externalId: String(PRODUCT),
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

  it('imports the documented response, reserves stock and is idempotent', async () => {
    await pull();
    const order = await detail(ORDER);
    expect(order).toMatchObject({
      status: 'created',
      channel: 'n11',
      subtotal: '150.00',
      discountTotal: '6.00',
      channelDiscountTotal: '9.00',
      total: '144.00',
    });
    expect(new Date(order.orderedAt).getTime()).toBe(1766829600000);
    expect(JSON.stringify(order)).not.toMatch(/gizli/i);
    expect(await stock()).toMatchObject({ onHand: 20, reserved: 3 });
    await pull();
    expect(await stock()).toMatchObject({ onHand: 20, reserved: 3 });
  });

  it('approves without a body; the local status follows the next pull', async () => {
    const { id } = await byNo(ORDER);
    const early = await post(`orders/${id}/n11/cancel`, {
      itemId: (await detail(ORDER)).items[0].id,
      quantity: 1,
      reasonId: 61,
    }).expect(422);
    expect(early.body.error?.code ?? early.body.code).toBe('N11_LINE_NOT_CANCELLABLE');
    const r = await post(`orders/${id}/n11/approve`).expect(200);
    expect(r.body.data).toEqual({ approved: 1, refused: 0 });
    expect((await byNo(ORDER)).status).toBe('created');
    await pull();
    expect((await byNo(ORDER)).status).toBe('picking');
    const cargo = await get(`orders/${id}/n11/cargo`).expect(200);
    expect(cargo.body.data).toMatchObject({
      status: 'Picking',
      carrier: 'Aras Kargo',
      campaignCode: `${ORDER}1`,
    });
  });

  it('cancels one unit; the replacement package does not reserve twice', async () => {
    const order = await detail(ORDER);
    await post(`orders/${order.id}/n11/cancel`, {
      itemId: order.items[0].id,
      quantity: 1,
      reasonId: 61,
    }).expect(200);
    expect(state.writes.at(-1)!.body).toContain('<orderItemId>1001</orderItemId>');
    await pull();
    expect((await get(`orders/${order.id}`).expect(200)).body.data.status).toBe('unsupplied');
    expect(await stock()).toMatchObject({ onHand: 20, reserved: 2 });
  });

  it('closes a split (Unpacked) package and ships the new ones', async () => {
    state.packages[1].status = 'Unpacked';
    state.packages.push(
      { id: `${ORDER}3`, line: 1003, quantity: 1, status: 'Picking' },
      { id: `${ORDER}4`, line: 1004, quantity: 1, status: 'Picking' },
    );
    await pull();
    expect(await stock()).toMatchObject({ onHand: 20, reserved: 2 });
    state.packages[2].status = 'Shipped';
    await pull();
    expect(await stock()).toMatchObject({ onHand: 19, reserved: 1 });
    expect(await detail(`${ORDER}/${ORDER}3`)).toMatchObject({
      status: 'shipped',
      trackingNo: 'TRK-1',
      cargoProvider: 'Aras Kargo',
    });
  });

  it('lists and approves waiting claims without buyer data', async () => {
    const base = `companies/${companyId}/channel-accounts/${accountId}/n11/claims`;
    const list = await get(`${base}/waiting`).expect(200);
    expect(list.body.data).toMatchObject([{ claimId: '1234' }]);
    expect(JSON.stringify(list.body)).not.toMatch(/gizli/i);
    await post(`${base}/1234/approve`).expect(200);
    expect(state.writes.at(-1)!.body).toContain('<claimReturnId>1234</claimReturnId>');
  });
});
