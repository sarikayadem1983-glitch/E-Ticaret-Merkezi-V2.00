import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { isValidVkn } from './../src/companies/tax-number.js';
import { createTestApp, purgeTenants, registerOwner } from './helpers.js';

const PASSWORD = 'Correct-Horse-9';

function vkn(prefix: string): string {
  const d = '0123456789'.split('').find((c) => isValidVkn(prefix + c));
  if (!d) throw new Error('no check digit');
  return prefix + d;
}
let seq = 0;
const uniqueVkn = () =>
  vkn(String((Date.now() + seq++) % 1e9).padStart(9, '0'));

describe('Manual returns (e2e, SHP-01)', () => {
  let app: INestApplication<App>;
  const run = randomUUID().slice(0, 8);
  const slugs = [`ret-a-${run}`, `ret-b-${run}`];
  let tokenA: string;
  let tokenB: string;
  let companyA: string;
  let warehouse: string;
  let v1: string;
  let v2: string;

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

  const onHand = async (variantId: string) =>
    (
      (
        await http()
          .get('/api/v1/stock-levels')
          .query({ warehouse_id: warehouse, variant_id: variantId })
          .set(bearer(tokenA))
          .expect(200)
      ).body.data[0] as { onHand: number } | undefined
    )?.onHand ?? 0;

  /** A manual order of 2 × v1 and 1 × v2, moved to `status` (shipping consumes stock). */
  const shippedOrder = async (status = 'shipped') => {
    const o = (
      await http()
        .post('/api/v1/orders')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          currency: 'TRY',
          items: [
            { variantId: v1, quantity: 2, unitPrice: '10.00' },
            { variantId: v2, quantity: 1, unitPrice: '20.00' },
          ],
        })
        .expect(201)
    ).body.data as {
      id: string;
      items: { id: string; variantId: string }[];
    };
    if (status !== 'created') {
      await setStatus(o.id, 'shipped');
      if (status !== 'shipped') await setStatus(o.id, status);
    }
    const line = (variantId: string) =>
      o.items.find((i) => i.variantId === variantId)!.id;
    return { id: o.id, l1: line(v1), l2: line(v2) };
  };
  const setStatus = (id: string, status: string) =>
    http()
      .post(`/api/v1/orders/${id}/status`)
      .set(bearer(tokenA))
      .send({ status })
      .expect(200);
  const createReturn = (
    orderId: string,
    items: { orderItemId: string; quantity: number }[],
    token = tokenA,
  ) =>
    http()
      .post(`/api/v1/orders/${orderId}/returns`)
      .set(bearer(token))
      .send({ reason: 'damaged', note: '  kutu ezik  ', items });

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
    [v1, v2] = (
      await http()
        .post('/api/v1/products')
        .set(bearer(tokenA))
        .send({
          companyId: companyA,
          name: `Ayakkabı ${run}`,
          variants: [{ sku: `R1-${run}` }, { sku: `R2-${run}` }],
        })
        .expect(201)
    ).body.data.variants.map((v: { id: string }) => v.id);
    warehouse = (
      await http()
        .post('/api/v1/warehouses')
        .set(bearer(tokenA))
        .send({ companyId: companyA, name: 'Ana Depo', isDefault: true })
        .expect(201)
    ).body.data.id;
    for (const variantId of [v1, v2]) {
      await http()
        .post('/api/v1/stock-movements')
        .set(bearer(tokenA))
        .send({
          warehouseId: warehouse,
          variantId,
          quantity: 50,
          reason: 'purchase',
        })
        .expect(201);
    }
  });

  afterAll(async () => {
    await app?.close();
    await purgeTenants(slugs);
  });

  it('request → approve with restock puts the goods back once', async () => {
    const o = await shippedOrder('delivered');
    const before = await onHand(v1);
    const created = await createReturn(o.id, [
      { orderItemId: o.l1, quantity: 1 },
    ]).expect(201);
    expect(created.body.data).toMatchObject({
      orderId: o.id,
      status: 'requested',
      reason: 'damaged',
      note: 'kutu ezik',
      restock: null,
      items: [
        {
          orderItemId: o.l1,
          sku: `R1-${run}`,
          quantity: 1,
          restockedQuantity: 0,
        },
      ],
    });
    // A request alone does not touch stock.
    expect(await onHand(v1)).toBe(before);

    const id = created.body.data.id as string;
    const approved = await http()
      .post(`/api/v1/returns/${id}/approve`)
      .set(bearer(tokenA))
      .send({ restock: true })
      .expect(200);
    expect(approved.body.data).toMatchObject({
      status: 'approved',
      restock: true,
      items: [{ restockedQuantity: 1 }],
    });
    expect(approved.body.data.decidedAt).toBeTruthy();
    expect(await onHand(v1)).toBe(before + 1);

    // A second decision is refused and changes nothing.
    const again = await http()
      .post(`/api/v1/returns/${id}/approve`)
      .set(bearer(tokenA))
      .send({ restock: true })
      .expect(409);
    expect(again.body.error.code).toBe('RETURN_ALREADY_DECIDED');
    expect(await onHand(v1)).toBe(before + 1);

    // Partially returned: the order is not closed.
    const order = await http()
      .get(`/api/v1/orders/${o.id}`)
      .set(bearer(tokenA))
      .expect(200);
    expect(order.body.data.status).toBe('delivered');
  });

  it('approve without restock writes stock off; reject leaves stock alone', async () => {
    const o = await shippedOrder();
    const before = await onHand(v2);
    const a = await createReturn(o.id, [
      { orderItemId: o.l2, quantity: 1 },
    ]).expect(201);
    await http()
      .post(`/api/v1/returns/${a.body.data.id}/approve`)
      .set(bearer(tokenA))
      .send({ restock: false, note: 'hasarlı, imha' })
      .expect(200)
      .expect((r) =>
        expect(r.body.data).toMatchObject({
          status: 'approved',
          restock: false,
          decisionNote: 'hasarlı, imha',
          items: [{ restockedQuantity: 0 }],
        }),
      );
    expect(await onHand(v2)).toBe(before);

    const b = await createReturn(o.id, [
      { orderItemId: o.l1, quantity: 2 },
    ]).expect(201);
    await http()
      .post(`/api/v1/returns/${b.body.data.id}/reject`)
      .set(bearer(tokenA))
      .send({ note: 'süre geçmiş' })
      .expect(200)
      .expect((r) =>
        expect(r.body.data).toMatchObject({
          status: 'rejected',
          restock: null,
        }),
      );
    // A rejected request frees its quantity again.
    await createReturn(o.id, [{ orderItemId: o.l1, quantity: 2 }]).expect(201);
  });

  it('full return of a manual order closes it as returned', async () => {
    const o = await shippedOrder('delivered');
    const r = await createReturn(o.id, [
      { orderItemId: o.l1, quantity: 2 },
      { orderItemId: o.l2, quantity: 1 },
    ]).expect(201);
    await http()
      .post(`/api/v1/returns/${r.body.data.id}/approve`)
      .set(bearer(tokenA))
      .send({ restock: true })
      .expect(200);
    const order = await http()
      .get(`/api/v1/orders/${o.id}`)
      .set(bearer(tokenA))
      .expect(200);
    expect(order.body.data.status).toBe('returned');
    expect(order.body.data.statusHistory.at(-1)).toMatchObject({
      fromStatus: 'delivered',
      toStatus: 'returned',
      source: 'user',
    });
  });

  it('refuses more than ordered, foreign lines, duplicates and unshipped orders', async () => {
    const o = await shippedOrder();
    await createReturn(o.id, [{ orderItemId: o.l1, quantity: 2 }]).expect(201);
    const over = await createReturn(o.id, [
      { orderItemId: o.l1, quantity: 1 },
    ]).expect(409);
    expect(over.body.error.code).toBe('RETURN_QUANTITY_EXCEEDS');

    const other = await shippedOrder();
    await createReturn(o.id, [{ orderItemId: other.l2, quantity: 1 }]).expect(
      422,
    );
    await createReturn(o.id, [
      { orderItemId: o.l2, quantity: 1 },
      { orderItemId: o.l2, quantity: 1 },
    ]).expect(422);
    await createReturn(o.id, [{ orderItemId: o.l2, quantity: 0 }]).expect(422);

    const fresh = await shippedOrder('created');
    const early = await createReturn(fresh.id, [
      { orderItemId: fresh.l1, quantity: 1 },
    ]).expect(409);
    expect(early.body.error.code).toBe('ORDER_NOT_RETURNABLE');
  });

  it('two concurrent requests for the last units: exactly one wins', async () => {
    const o = await shippedOrder();
    const results = await Promise.all([
      createReturn(o.id, [{ orderItemId: o.l1, quantity: 2 }]),
      createReturn(o.id, [{ orderItemId: o.l1, quantity: 2 }]),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
  });

  it('restock of a line that never left stock is refused, not silently skipped', async () => {
    // A company without warehouses keeps no stock: shipping consumes nothing.
    const bare = (
      await http()
        .post('/api/v1/companies')
        .set(bearer(tokenA))
        .send({
          legalName: `Depo yok ${run}`,
          taxNumber: uniqueVkn(),
          taxOffice: 'Kadıköy',
          addressLine: 'Moda Cad. No: 2',
          district: 'Kadıköy',
          city: 'İstanbul',
        })
        .expect(201)
    ).body.data.id as string;
    const [variant] = (
      await http()
        .post('/api/v1/products')
        .set(bearer(tokenA))
        .send({
          companyId: bare,
          name: `Şapka ${run}`,
          variants: [{ sku: `R3-${run}` }],
        })
        .expect(201)
    ).body.data.variants.map((v: { id: string }) => v.id);
    const order = (
      await http()
        .post('/api/v1/orders')
        .set(bearer(tokenA))
        .send({
          companyId: bare,
          currency: 'TRY',
          items: [{ variantId: variant, quantity: 1, unitPrice: '5.00' }],
        })
        .expect(201)
    ).body.data;
    await setStatus(order.id, 'shipped');
    const r = await createReturn(order.id, [
      { orderItemId: order.items[0].id, quantity: 1 },
    ]).expect(201);
    const refused = await http()
      .post(`/api/v1/returns/${r.body.data.id}/approve`)
      .set(bearer(tokenA))
      .send({ restock: true })
      .expect(409);
    expect(refused.body.error.code).toBe('NOTHING_TO_RESTOCK');
    // Still open; approving without restock works.
    await http()
      .post(`/api/v1/returns/${r.body.data.id}/approve`)
      .set(bearer(tokenA))
      .send({ restock: false })
      .expect(200);
  });

  it('lists returns and filters by status; the other tenant sees nothing', async () => {
    const list = await http()
      .get('/api/v1/returns')
      .query({ status: 'approved' })
      .set(bearer(tokenA))
      .expect(200);
    expect(list.body.meta.total).toBeGreaterThan(0);
    expect(
      list.body.data.every((r: { status: string }) => r.status === 'approved'),
    ).toBe(true);
    const anyId = list.body.data[0].id as string;
    const orderId = list.body.data[0].orderId as string;

    const other = await http()
      .get('/api/v1/returns')
      .set(bearer(tokenB))
      .expect(200);
    expect(other.body.meta.total).toBe(0);
    await http()
      .get(`/api/v1/returns/${anyId}`)
      .set(bearer(tokenB))
      .expect(404);
    await http()
      .get(`/api/v1/orders/${orderId}/returns`)
      .set(bearer(tokenB))
      .expect(404);
    await http()
      .post(`/api/v1/returns/${anyId}/reject`)
      .set(bearer(tokenB))
      .send({})
      .expect(404);

    const forOrder = await http()
      .get(`/api/v1/orders/${orderId}/returns`)
      .set(bearer(tokenA))
      .expect(200);
    expect(forOrder.body.data.length).toBeGreaterThan(0);
  });
});
