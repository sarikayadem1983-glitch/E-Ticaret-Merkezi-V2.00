import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import {
  PRISMA,
  type TenantPrismaClient,
} from './../src/database/prisma.service.js';
import type { OrderStatus } from './../src/orders/order-status.js';
import {
  OrdersService,
  type ChannelPackage,
} from './../src/orders/orders.service.js';
import { ExternalRefsRepository } from './../src/sync/external-refs.repository.js';
import { TenantContext } from './../src/tenancy/tenant-context.js';
import {
  claims,
  createTestApp,
  ownerPool,
  purgeTenants,
  registerOwner,
} from './helpers.js';

const PASSWORD = 'Correct-Horse-9';
const CREDS = {
  supplierId: '987650',
  apiKey: 'ak-tyo-abcdefgh-1111',
  apiSecret: 'as-tyo-zyxwvuts-2222',
};

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));
const KEK = randomBytes(32).toString('base64');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('Trendyol order import (e2e, INT-TY-03a)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`tyo-a-${run}`];
  let token: string;
  let tenantId: string;
  let companyId: string;
  let accountId: string;
  let variantId: string;
  let syncJobId: string;
  let orders: OrdersService;
  let refs: ExternalRefsRepository;

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const asT = <T>(fn: () => Promise<T>) => TenantContext.run(tenantId, fn);
  const barcode = () => `TYB-${run}`;

  const pkg = (
    packageId: string,
    status: OrderStatus,
    lineBarcode = barcode(),
  ): ChannelPackage => ({
    companyId,
    channel: 'trendyol',
    channelAccountId: accountId,
    externalOrderNo: `9${run}/${packageId}`,
    status,
    currency: 'TRY',
    subtotal: '200.00',
    discountTotal: '20.00',
    channelDiscountTotal: '0.00',
    total: '180.00',
    orderedAt: new Date('2026-11-27T10:00:00Z'),
    lines: [
      {
        externalLineId: `L-${packageId}`,
        barcode: lineBarcode,
        sku: 'X',
        name: 'Kalem',
        quantity: 2,
        unitPrice: '100.00',
        discount: '20.00',
        vatRate: '20.00',
        lineTotal: '180.00',
      },
    ],
  });

  let linked = 0;
  const apply = (p: ChannelPackage) =>
    asT(async () =>
      orders.applyChannelPackage(p, {
        claim: (tx) =>
          refs.claim(
            {
              channelAccountId: accountId,
              entityType: 'order',
              externalId: `${run}-${p.externalOrderNo.split('/')[1]}`,
              externalUpdatedAt: null,
              payloadHash: sha(p.status),
              syncJobId,
            },
            tx,
          ),
        link: (refId, localId, tx) =>
          refs.linkLocal(accountId, refId, localId, tx),
        variantIdsByBarcode: await refs.localIdsByExternal(
          accountId,
          'variant',
          p.lines.flatMap((l) => (l.barcode ? [l.barcode] : [])),
        ),
        syncJobId,
        onLinesLinked: (n) => {
          linked += n;
        },
      }),
    );

  const level = async () => {
    const rows = (
      await http()
        .get(`/api/v1/stock-levels?variant_id=${variantId}`)
        .set(bearer(token))
        .expect(200)
    ).body.data as { onHand: number; reserved: number }[];
    return rows[0];
  };
  const byNo = async (packageId: string) =>
    (
      await http()
        .get('/api/v1/orders')
        .query({ search: `9${run}/${packageId}` })
        .set(bearer(token))
        .expect(200)
    ).body.data as { id: string; status: string; channel: string }[];
  const detail = async (id: string) =>
    (await http().get(`/api/v1/orders/${id}`).set(bearer(token)).expect(200))
      .body.data;

  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const key of ['CHANNEL_KEKS', 'CHANNEL_KEK_ACTIVE']) {
      saved[key] = process.env[key];
    }
    process.env.CHANNEL_KEKS = `e2eo:${KEK}`;
    process.env.CHANNEL_KEK_ACTIVE = 'e2eo';
    app = await createTestApp();
    orders = app.get(OrdersService);
    refs = app.get(ExternalRefsRepository);
    const prisma = app.get<TenantPrismaClient>(PRISMA);
    token = (
      await registerOwner(app, {
        tenantName: `Mağaza ${slugs[0]}`,
        tenantSlug: slugs[0],
        name: 'Sahip',
        email: `${slugs[0]}@test.local`,
        password: PASSWORD,
      })
    ).body.data.accessToken as string;
    ({ tid: tenantId } = claims(token));
    companyId = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(token))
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
    accountId = (
      await http()
        .post(`/api/v1/companies/${companyId}/channel-accounts`)
        .set(bearer(token))
        .send({ channel: 'trendyol', name: `TY ${run}`, credentials: CREDS })
        .expect(201)
    ).body.data.id;
    variantId = (
      await http()
        .post('/api/v1/products')
        .set(bearer(token))
        .send({
          companyId,
          name: `Kalem ${run}`,
          variants: [{ sku: `TY1-${run}`, barcode: barcode() }],
        })
        .expect(201)
    ).body.data.variants[0].id;
    const warehouseId = (
      await http()
        .post('/api/v1/warehouses')
        .set(bearer(token))
        .send({ companyId, name: 'Ana', isDefault: true })
        .expect(201)
    ).body.data.id as string;
    await http()
      .post('/api/v1/stock-movements')
      .set(bearer(token))
      .send({ warehouseId, variantId, quantity: 10, reason: 'opening' })
      .expect(201);
    syncJobId = await asT(async () => {
      const job = await prisma.syncJob.create({
        data: {
          tenantId,
          companyId,
          channelAccountId: accountId,
          kind: 'trendyol.orders.pull',
          idempotencyKey: `test-${run}`,
        },
        select: { id: true },
      });
      const ref = await refs.claim({
        channelAccountId: accountId,
        entityType: 'variant',
        externalId: barcode(),
        externalUpdatedAt: null,
        payloadHash: sha('v'),
        syncJobId: job.id,
      });
      await refs.linkLocal(accountId, ref.refId, variantId);
      return job.id;
    });
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('imports a package once, matched and reserved', async () => {
    expect(await apply(pkg('P1', 'created'))).toBe('created');
    expect(await apply(pkg('P1', 'created'))).toBe('unchanged');
    const found = await byNo('P1');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ status: 'created', channel: 'trendyol' });
    expect(await level()).toMatchObject({ onHand: 10, reserved: 2 });
    const d = await detail(found[0].id);
    expect(d.items[0]).toMatchObject({ variantId, lineTotal: '180.00' });
    expect(d.statusHistory[0]).toMatchObject({ source: 'channel' });
    // Ship-by rule: 24 hours after the order date (a Friday).
    expect(d.slaDeadline).toBe('2026-11-28T10:00:00.000Z');
  });

  it('a channel cancel releases the reservation', async () => {
    expect(await apply(pkg('P1', 'cancelled'))).toBe('status_changed');
    expect(await level()).toMatchObject({ onHand: 10, reserved: 0 });
    expect((await byNo('P1'))[0].status).toBe('cancelled');
  });

  it('a refused transition changes nothing and is retried', async () => {
    expect(await apply(pkg('P1', 'shipped'))).toBe('status_refused');
    expect((await byNo('P1'))[0].status).toBe('cancelled');
    expect(await apply(pkg('P1', 'shipped'))).toBe('status_refused');
  });

  it('shipping consumes stock; an order first seen delivered does not', async () => {
    expect(await apply(pkg('P2', 'created'))).toBe('created');
    expect(await apply(pkg('P2', 'shipped'))).toBe('status_changed');
    expect(await level()).toMatchObject({ onHand: 8, reserved: 0 });
    expect(await apply(pkg('P3', 'delivered'))).toBe('created');
    expect(await level()).toMatchObject({ onHand: 8, reserved: 0 });
  });

  it('an unmatched line imports without a variant', async () => {
    expect(await apply(pkg('P4', 'created', `NONE-${run}`))).toBe('created');
    const [o] = await byNo('P4');
    expect((await detail(o.id)).items[0].variantId).toBeNull();
    expect(await level()).toMatchObject({ onHand: 8, reserved: 0 });
  });

  it('links lines of a closed order once their product exists, without touching stock', async () => {
    const late = `LATE-${run}`;
    const itemOf = async (packageId: string) =>
      (await detail((await byNo(packageId))[0].id)).items[0];
    const before = await level();

    // Both orders arrive before their product.
    expect(await apply(pkg('P5', 'created', late))).toBe('created');
    expect(await apply(pkg('P6', 'delivered', late))).toBe('created');

    await asT(async () => {
      const ref = await refs.claim({
        channelAccountId: accountId,
        entityType: 'variant',
        externalId: late,
        externalUpdatedAt: null,
        payloadHash: sha('late'),
        syncJobId,
      });
      await refs.linkLocal(accountId, ref.refId, variantId);
    });
    linked = 0;

    // Delivered and otherwise unchanged: linked once.
    expect(await apply(pkg('P6', 'delivered', late))).toBe('unchanged');
    expect((await itemOf('P6')).variantId).toBe(variantId);
    expect(linked).toBe(1);
    await apply(pkg('P6', 'delivered', late));
    expect(linked).toBe(1);

    // An order that can still ship stays unlinked: shipping it would take local stock.
    expect(await apply(pkg('P5', 'created', late))).toBe('unchanged');
    expect(await apply(pkg('P5', 'shipped', late))).toBe('status_changed');
    expect((await itemOf('P5')).variantId).toBeNull();
    expect(linked).toBe(1);

    // Linked in the same run that delivers it.
    expect(await apply(pkg('P5', 'delivered', late))).toBe('status_changed');
    expect((await itemOf('P5')).variantId).toBe(variantId);
    expect(linked).toBe(2);
    expect(await level()).toEqual(before);
  });

  it('channel status write (INT-TY-03c) checks body, package and live flag', async () => {
    const send = (id: string, body: unknown, auth = true) => {
      const r = http().post(`/api/v1/orders/${id}/channel-status`);
      return (auth ? r.set(bearer(token)) : r).send(body as object);
    };
    // Numeric package and line ids, as Trendyol sends them.
    const num = `7${String(Date.now()).slice(-9)}`;
    const p = pkg(num, 'created');
    p.lines[0].externalLineId = `8${num.slice(1)}`;
    expect(await apply(p)).toBe('created');
    const [o] = await byNo(num);

    await send(o.id, { status: 'picking' }, false).expect(401);
    const bad = await send(o.id, { status: 'shipped' }).expect(422);
    expect(JSON.stringify(bad.body)).toContain('VALIDATION_ERROR');
    await send(randomUUID(), { status: 'picking' }).expect(404);

    // A line without a Trendyol line id cannot be sent.
    const [old] = await byNo('P4');
    const r1 = await send(old.id, { status: 'unsupplied', reasonId: 500 });
    expect(r1.status).toBe(422);
    expect(JSON.stringify(r1.body)).toContain('CHANNEL_STATUS_NOT_SUPPORTED');

    // A valid request is refused while live calls are off.
    const r2 = await send(o.id, {
      status: 'invoiced',
      invoiceNumber: 'ABC2026000000001',
    });
    expect(r2.status).toBe(422);
    expect(JSON.stringify(r2.body)).toContain('SYNC_LIVE_CALLS_DISABLED');
    expect((await byNo(num))[0].status).toBe('created');
  });

  it('claim approve/reject (INT-TY-03c-2) checks auth, body and live flag', async () => {
    const base = `/api/v1/companies/${companyId}/channel-accounts/${accountId}/trendyol/claims`;
    await http()
      .post(`${base}/c1/approve`)
      .send({ claimItemIds: ['i1'] })
      .expect(401);
    const bad = await http()
      .post(`${base}/c1/reject`)
      .set(bearer(token))
      .send({ claimItemIds: ['i1'], reasonId: 51, description: 'x' })
      .expect(422);
    expect(JSON.stringify(bad.body)).toContain('VALIDATION_ERROR');
    const off = await http()
      .post(`${base}/c1/approve`)
      .set(bearer(token))
      .send({ claimItemIds: ['i1'] })
      .expect(422);
    expect(JSON.stringify(off.body)).toContain('SYNC_LIVE_CALLS_DISABLED');
    const list = await http()
      .get(`${base}/waiting`)
      .set(bearer(token))
      .expect(422);
    expect(JSON.stringify(list.body)).toContain('SYNC_LIVE_CALLS_DISABLED');
  });

  it('content push (INT-TY-01b) validates the selection and starts one job', async () => {
    const url = `/api/v1/companies/${companyId}/channel-accounts/${accountId}/trendyol/content-push`;
    await http()
      .post(url)
      .set(bearer(token))
      .send({ productIds: [] })
      .expect(422);
    const id = randomUUID();
    const first = await http()
      .post(url)
      .set(bearer(token))
      .send({ productIds: [id] })
      .expect(202);
    const again = await http()
      .post(url)
      .set(bearer(token))
      .send({ productIds: [id] })
      .expect(202);
    expect(again.body.data.syncJobId).toBe(first.body.data.syncJobId);
  });

  it('the pull ends a carrier suggestion that is done or too late', async () => {
    const cargo = (provider: string) => ({
      cargo: { provider, trackingNo: 'T1', trackingUrl: null },
    });
    const pool = ownerPool();
    const suggest = async (packageId: string) => {
      await apply(pkg(packageId, 'created'));
      const { id } = (await byNo(packageId))[0];
      await pool.query(
        "UPDATE orders SET suggested_carrier = 'YKMP', suggested_carrier_note = 'Ağır' WHERE id = $1",
        [id],
      );
      return id;
    };
    try {
      const done = await suggest('870001');
      await apply({ ...pkg('870001', 'picking'), ...cargo('Yurtiçi Kargo') });
      expect(await detail(done)).toMatchObject({
        suggestedCarrier: null,
        suggestedCarrierNote: null,
      });

      const late = await suggest('870002');
      await apply({ ...pkg('870002', 'picking'), ...cargo('Aras Kargo') });
      expect((await detail(late)).suggestedCarrier).toBe('YKMP');
      await apply({ ...pkg('870002', 'invoiced'), ...cargo('Aras Kargo') });
      expect((await detail(late)).suggestedCarrier).toBeNull();

      // Both columns or none, and only known codes.
      for (const [code, note] of [
        ['YKMP', null],
        [null, 'x'],
        ['XYZ', 'x'],
      ]) {
        await expect(
          pool.query(
            'UPDATE orders SET suggested_carrier = $2, suggested_carrier_note = $3 WHERE id = $1',
            [late, code, note],
          ),
        ).rejects.toThrow('orders_suggested_carrier_valid');
      }
    } finally {
      await pool.end();
    }
  });

  it('packs a mixed order whose barcode arrives after scanning started', async () => {
    const mixed = (
      packageId: string,
      status: OrderStatus,
      withBarcode: boolean,
    ): ChannelPackage => {
      const base = pkg(packageId, status);
      const line = (
        n: number,
        code: string,
        name: string,
        quantity: number,
      ) => ({
        ...base.lines[0],
        externalLineId: `L-${packageId}-${n}`,
        barcode: `none-${run}-${n}`,
        productBarcode: withBarcode ? code : null,
        sku: n === 1 ? `K-${run}` : 'merchantSku',
        name,
        quantity,
      });
      return {
        ...base,
        lines: [
          line(1, `K-${run}`, 'Kalem', 2),
          line(2, `P-${run}`, 'Mavi Pantolon', 1),
          line(3, `T-${run}`, 'Kırmızı Tişört', 1),
        ],
      };
    };
    const scan = (orderId: string, code: string) =>
      http()
        .post('/api/v1/pickpack/scan')
        .set(bearer(token))
        .send({ orderId, barcode: code });

    expect(await apply(mixed('pack1', 'created', false))).toMatch(/^created/);
    const [{ id }] = await byNo('pack1');
    // Old state: both placeholder lines are one target; the real barcode is refused.
    await scan(id, `K-${run}`).expect(200);
    await scan(id, `P-${run}`).expect(400);

    expect(await apply(mixed('pack1', 'created', true))).toBe('unchanged');
    const lines = (await detail(id)).items as {
      name: string;
      barcode: string | null;
    }[];
    expect(lines.map((l) => l.barcode).sort()).toEqual(
      [`K-${run}`, `P-${run}`, `T-${run}`].sort(),
    );

    // The earlier scan is kept; two parallel scans on the rebuilt session are both counted.
    const parallel = await Promise.all([
      scan(id, `P-${run}`),
      scan(id, `K-${run}`),
    ]);
    expect(parallel.map((r) => r.status)).toEqual([200, 200]);
    await scan(id, `K-${run}`).expect(409);
    const last = await scan(id, `T-${run}`).expect(200);
    expect(last.body.data.completed).toBe(true);
    const pool = ownerPool();
    try {
      const { rows } = await pool.query(
        'SELECT pack_status FROM orders WHERE id = $1',
        [id],
      );
      expect(rows[0].pack_status).toBe('PACKED');
    } finally {
      await pool.end();
    }
  });

  it('fills the barcode even when the channel status is refused', async () => {
    const withCode = (status: OrderStatus): ChannelPackage => {
      const base = pkg('ref1', status, `none-${run}-ref`);
      return {
        ...base,
        lines: [{ ...base.lines[0], productBarcode: `R-${run}` }],
      };
    };
    expect(await apply(pkg('ref1', 'picking', `none-${run}-ref`))).toMatch(
      /^created/,
    );
    const [{ id }] = await byNo('ref1');
    expect(await apply(withCode('created'))).toBe('status_refused');
    const after = await detail(id);
    expect(after.status).toBe('picking');
    expect(after.items[0].barcode).toBe(`R-${run}`);
  });

  it('links an unmatched line of a closed order only: preview, auto-link, stock untouched', async () => {
    const base = pkg('link1', 'delivered', `none-${run}-link`);
    // A shippable order stays unlinked: shipping it would deduct stock a second time.
    const open = pkg('link2', 'created', `none-${run}-open`);
    await apply({
      ...open,
      lines: [{ ...open.lines[0], productBarcode: barcode() }],
    });
    await apply({
      ...base,
      lines: [
        {
          ...base.lines[0],
          sku: 'merchantSku',
          productBarcode: barcode(),
          quantity: 1,
        },
      ],
    });
    const [{ id }] = await byNo('link1');
    const itemId = (await detail(id)).items[0].id as string;
    const auto = (dry_run: boolean) =>
      http()
        .post('/api/v1/orders/items/auto-link')
        .set(bearer(token))
        .send({ company_id: companyId, dry_run })
        .expect(200);
    const link = (variant: string) =>
      http()
        .post(`/api/v1/orders/${id}/items/${itemId}/link`)
        .set(bearer(token))
        .send({ variantId: variant });

    const preview = (await auto(true)).body.data;
    expect(preview.matched).toBeGreaterThanOrEqual(1);
    expect(preview.linked).toBe(0);
    expect((await detail(id)).items[0].variantId).toBeNull();
    await link(randomUUID()).expect(404);

    const before = await level();
    expect((await auto(false)).body.data.linked).toBe(preview.matched);
    expect((await detail(id)).items[0].variantId).toBe(variantId);
    await link(variantId).expect(409);
    expect(await level()).toEqual(before);

    const [{ id: openId }] = await byNo('link2');
    const openItem = (await detail(openId)).items[0];
    expect(openItem.variantId).toBeNull();
    const refused = await http()
      .post(`/api/v1/orders/${openId}/items/${openItem.id}/link`)
      .set(bearer(token))
      .send({ variantId })
      .expect(409);
    expect(refused.body.error.code).toBe('ORDER_NOT_LINKABLE');
  });

  it('starting a pull validates days', async () => {
    await http()
      .post(
        `/api/v1/companies/${companyId}/channel-accounts/${accountId}/trendyol/orders-pull`,
      )
      .set(bearer(token))
      .send({ days: 30 })
      .expect(422);
  });
});
